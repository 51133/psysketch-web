/// <reference types="web-bluetooth" />

import { Capacitor } from '@capacitor/core'

export interface PenSensorFrame {
  timestamp: number
  pr1: number; pr2: number; pr3: number
  pe1: number; pe2: number; pe3: number
  angleX: number; angleY: number; angleZ: number
  accelX: number; accelY: number; accelZ: number
}

export type PenConnectionState = 'idle' | 'scanning' | 'connecting' | 'connected' | 'disconnected'

const PEN_DEVICE_NAME = 'GX-PD001'
const CMD_START_STOP = 0x02

type NativeListenerHandle = { remove: () => Promise<void> | void }

type NativePenBlePlugin = {
  isAvailable?: () => Promise<{ available: boolean }>
  connect: (options?: { deviceName?: string }) => Promise<{ name?: string }>
  startCollection: () => Promise<void>
  stopCollection: () => Promise<void>
  disconnect: () => Promise<void>
  addListener: (eventName: string, listenerFunc: (event: any) => void) => Promise<NativeListenerHandle>
}

function getNativePenBle(): NativePenBlePlugin | null {
  const plugins = (window as any)?.Capacitor?.Plugins
  return plugins?.PenBle || null
}

function buildStartStopFrame(start: boolean): Uint8Array {
  const frame = new Uint8Array(7)
  frame[0] = 0xAA; frame[1] = 0xD1; frame[2] = CMD_START_STOP;
  frame[3] = 0x01; frame[4] = start ? 0x01 : 0x00;
  frame[5] = 0x0D; frame[6] = 0x0A;
  return frame
}

function parseDataFrame(view: DataView, byteOffset: number = 0): PenSensorFrame {
  const off = byteOffset
  return {
    // 【核心修改】：彻底抛弃 Date.now()，与画板 rawEvent.timeStamp 统一采用单调高精度时间轴
    timestamp: performance.now(), 
    pr1: view.getFloat32(off, false),
    pr2: view.getFloat32(off + 4, false),
    pr3: view.getFloat32(off + 8, false),
    pe1: view.getFloat32(off + 12, false),
    pe2: view.getFloat32(off + 16, false),
    pe3: view.getFloat32(off + 20, false),
    angleX: view.getInt16(off + 24, false) / 100,
    angleY: view.getInt16(off + 26, false) / 100,
    angleZ: view.getInt16(off + 28, false) / 100,
    accelX: view.getInt16(off + 30, false),
    accelY: view.getInt16(off + 32, false),
    accelZ: view.getInt16(off + 34, false),
  }
}

function isFiniteFrame(frame: PenSensorFrame): boolean {
  return Object.values(frame).every((value) => Number.isFinite(value));
}

function isPlausibleFrame(frame: PenSensorFrame): boolean {
  const voltages = [frame.pr1, frame.pr2, frame.pr3, frame.pe1, frame.pe2, frame.pe3];
  const angles = [frame.angleX, frame.angleY, frame.angleZ];
  const accels = [frame.accelX, frame.accelY, frame.accelZ];
  return isFiniteFrame(frame)
    && voltages.every((value) => Math.abs(value) <= 10)
    && angles.every((value) => Math.abs(value) <= 360)
    && accels.every((value) => Math.abs(value) <= 32767);
}

export class PenBleService {
  private device: BluetoothDevice | null = null
  private server: BluetoothRemoteGATTServer | null = null
  private txChar: BluetoothRemoteGATTCharacteristic | null = null
  private rxChar: BluetoothRemoteGATTCharacteristic | null = null
  private rxWriteWithResponse = false
  private notifyHandler: ((e: Event) => void) | null = null
  private byteBuffer: number[] = []
  private readonly MAX_BUFFER = 8192
  private frameCallback: ((frame: PenSensorFrame) => void) | null = null
  private _state: PenConnectionState = 'idle'
  private stateListeners: Array<(s: PenConnectionState) => void> = []

  // 【修复2】防假死、防阻塞的软件阀门
  private isNotifying = false;
  private isCollecting = false;
  private usingNative = false;
  private nativeDataListener: NativeListenerHandle | null = null;
  private nativeStateListener: NativeListenerHandle | null = null;

  get state(): PenConnectionState { return this._state }
  private setState(s: PenConnectionState) {
    this._state = s; this.stateListeners.forEach((fn) => fn(s))
  }
  onStateChange(fn: (s: PenConnectionState) => void) { this.stateListeners.push(fn) }
  onFrame(fn: (frame: PenSensorFrame) => void) { this.frameCallback = fn }

  async connect(deviceName: string = PEN_DEVICE_NAME): Promise<string> {
    const nativeBle = getNativePenBle();
    if (Capacitor.isNativePlatform() && nativeBle) {
      this.usingNative = true;
      this.setState('scanning');
      try {
        await this.ensureNativeListeners(nativeBle);
        this.setState('connecting');
        const ret = await nativeBle.connect({ deviceName });
        this.setState('connected');
        return ret.name || deviceName;
      } catch (err: any) {
        this.setState('disconnected');
        throw err;
      }
    }

    this.usingNative = false;
    if (!('bluetooth' in navigator)) throw new Error('不支持 Web Bluetooth API')
    try {
      this.setState('scanning')
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ name: deviceName }, { namePrefix: deviceName }],
        optionalServices: [
          '0000ffe0-0000-1000-8000-00805f9b34fb', '974cbe30-3e83-465e-acde-6f92fe712134',
          '11110100-0000-0000-0000-00000000ffff', 0xfff0, 0xffe0, 0x180a,
          '4fafc201-1fb5-459e-8fcc-c5c9c331914b', '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
        ]
      })
      const actualName = this.device.name || '(未知)'
      
      this.device.addEventListener('gattserverdisconnected', () => {
        console.warn('[PenBLE] 设备物理断开'); this.disconnect();
      });

      if (!this.device.gatt) throw new Error('不支持 GATT')
      this.setState('connecting')
      this.server = await this.device.gatt.connect()

      const services = await this.server.getPrimaryServices()
      for (const svc of services) {
        try {
          const chars = await svc.getCharacteristics()
          for (const char of chars) {
            if (char.properties.notify && !this.txChar) this.txChar = char;
            if (char.properties.write || char.properties.writeWithoutResponse) {
              this.rxChar = char; this.rxWriteWithResponse = char.properties.write;
            }
          }
        } catch {}
      }
      if (!this.txChar) throw new Error('未找到 notify 特征值')
      this.setState('connected')
      return actualName
    } catch (err: any) {
      this.setState('disconnected'); throw err;
    }
  }

  private extractFrames(): void {
    while (this.byteBuffer.length >= 7) {
      // 1. 寻找帧头 AA D1
      let headerIdx = -1;
      for (let i = 0; i <= this.byteBuffer.length - 2; i++) {
        if (this.byteBuffer[i] === 0xAA && this.byteBuffer[i + 1] === 0xD1) {
          headerIdx = i;
          break;
        }
      }

      if (headerIdx === -1) {
        this.byteBuffer.splice(0, this.byteBuffer.length - 1);
        return;
      }
      
      // 截掉前面的垃圾数据
      if (headerIdx > 0) {
        this.byteBuffer.splice(0, headerIdx);
      }

      const cmd = this.byteBuffer[2];
      const len = this.byteBuffer[3];

      // ==========================================
      // 情况 1: 启停命令的反馈帧 (长度 7 字节)
      // ==========================================
      if (cmd === 0x02) {
        if (this.byteBuffer.length >= 7) {
          if (this.byteBuffer[5] === 0x0D && this.byteBuffer[6] === 0x0A) {
            this.byteBuffer.splice(0, 7); // 消耗掉该帧
            continue;
          } else {
            this.byteBuffer.shift(); continue; // 格式错乱，扔掉帧头继续找
          }
        } else return; // 等数据收全
      }

      // ==========================================
      // 情况 2: 核心传感器数据帧 (总长 43 字节)
      // 特征: 指令 0x01, 长度 0x24 (36字节)
      // ==========================================
      else if (cmd === 0x01 && len === 0x24) {
        if (this.byteBuffer.length >= 43) {
          // 直接检查第 41 和 42 字节是不是帧尾 0D 0A
          if (this.byteBuffer[41] === 0x0D && this.byteBuffer[42] === 0x0A) {
            
            // 【完美捕获】无视 CRC，直接提取这 43 个字节！
            const frameBytes = this.byteBuffer.splice(0, 43);
            
            try {
              // 提取中间的 36 字节有效载荷 (索引 4 到 39)
              const payloadView = new DataView(new Uint8Array(frameBytes.slice(4, 40)).buffer);
              const frame = parseDataFrame(payloadView);
              if (!isPlausibleFrame(frame)) continue;
              this.frameCallback?.(frame);
            } catch (err) {
              console.error("[PenBLE] 数据解析异常:", err);
            }
            continue;
          } else {
            // 如果帧尾不是 0D 0A，说明有错位，抛弃帧头继续找
            this.byteBuffer.shift(); continue;
          }
        } else return; // 数据不够 43 字节，等下一波
      }

      // 如果既不是 01 也不是 02，说明是脏数据，扔掉帧头
      else {
        this.byteBuffer.shift();
      }
    }
  }

  private async writeCommand(data: Uint8Array): Promise<void> {
    if (!this.rxChar) return
    try {
      if (this.rxWriteWithResponse) await this.rxChar.writeValue(data.buffer as ArrayBuffer)
      else await this.rxChar.writeValueWithoutResponse(data.buffer as ArrayBuffer)
    } catch {}
  }

  async startCollection(): Promise<void> {
    if (this.usingNative) {
      const nativeBle = getNativePenBle();
      if (!nativeBle) throw new Error('原生BLE插件不可用');
      this.isCollecting = true; this.byteBuffer = [];
      await nativeBle.startCollection();
      return;
    }

    if (!this.txChar) throw new Error('未连接设备')
    this.isCollecting = true; this.byteBuffer = [];

    // 设置一个全局计数器，只抓取前 15 个包，防止控制台卡死
    (window as any).debugPacketCount = 0; 

    if (!this.isNotifying) {
      this.notifyHandler = (e: any) => {
        if (!this.isCollecting) return;
        const dataView: DataView = e.target.value
        if (dataView) {
          const bytes = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength)
          this.byteBuffer.push(...Array.from(bytes))
          if (this.byteBuffer.length > this.MAX_BUFFER) this.byteBuffer.splice(0, this.byteBuffer.length - this.MAX_BUFFER)
          this.extractFrames()
        }
      }
      this.txChar.addEventListener('characteristicvaluechanged', this.notifyHandler)
      try { await this.txChar.startNotifications(); this.isNotifying = true } 
      catch (err) { this.isCollecting = false; throw err }
    }
    if (this.rxChar) { try { await this.writeCommand(buildStartStopFrame(true)) } catch {} }
  }

  async stopCollection(): Promise<void> {
    if (this.usingNative) {
      this.isCollecting = false; this.byteBuffer = [];
      const nativeBle = getNativePenBle();
      if (nativeBle) await nativeBle.stopCollection();
      return;
    }

    if (!this.txChar) return
    this.isCollecting = false; this.byteBuffer = [];
    if (this.rxChar) { try { await this.writeCommand(buildStartStopFrame(false)) } catch {} }
  }

  async disconnect(): Promise<void> {
    this.isCollecting = false
    if (this.usingNative) {
      const nativeBle = getNativePenBle();
      try { await nativeBle?.disconnect() } catch {}
      try { await this.nativeDataListener?.remove() } catch {}
      try { await this.nativeStateListener?.remove() } catch {}
      this.nativeDataListener = null;
      this.nativeStateListener = null;
      this.usingNative = false;
      this.byteBuffer = [];
      this.setState('disconnected');
      return;
    }

    try { await this.stopCollection() } catch {}
    if (this.txChar && this.isNotifying) {
      try { await this.txChar.stopNotifications(); } catch {}
    }
    this.isNotifying = false;
    if (this.server && this.server.connected) {
      try { this.server.disconnect() } catch {}
    }
    this.device = null; this.server = null; this.txChar = null; this.rxChar = null;
    this.setState('disconnected')
  }

  private async ensureNativeListeners(nativeBle: NativePenBlePlugin) {
    if (!this.nativeDataListener) {
      this.nativeDataListener = await nativeBle.addListener('penBleData', (event: any) => {
        if (!this.isCollecting) return;
        if (Array.isArray(event?.bytesBatch)) {
          event.bytesBatch.forEach((bytes: number[]) => {
            if (Array.isArray(bytes)) this.byteBuffer.push(...bytes);
          });
        } else if (Array.isArray(event?.bytes)) {
          this.byteBuffer.push(...event.bytes);
        } else {
          return;
        }
        if (this.byteBuffer.length > this.MAX_BUFFER) this.byteBuffer.splice(0, this.byteBuffer.length - this.MAX_BUFFER);
        this.extractFrames();
      });
    }
    if (!this.nativeStateListener) {
      this.nativeStateListener = await nativeBle.addListener('penBleState', (event: any) => {
        if (['connecting', 'connected', 'disconnected'].includes(event?.state)) this.setState(event.state);
      });
    }
  }
}

export const penBle = new PenBleService()
