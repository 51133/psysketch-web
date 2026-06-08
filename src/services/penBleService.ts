/// <reference types="web-bluetooth" />

/**
 * 智能笔 BLE 数据采集服务 (v3 — 双特征值 + 完整帧写入)
 *
 * 协议来源：帕金森检测笔通讯协议-指令数据说明.xlsx
 *
 * 帧格式 (字节):
 *   0-1:  帧头 AA D1
 *   2:    指令 (0x01=数据上传, 0x02=启停)
 *   3:    负载长度 n
 *   4..:  负载 (n 字节)
 *   -3:   CRC-8 (多项式 0x07, 初值 0x00, 对 指令+长度+负载 计算)
 *   -2,-1: 帧尾 0D 0A
 *
 * 数据上传帧 (指令=0x01, n=0x24=36):
 *   4-7:   压阻1  float32 big-endian (V)
 *   8-11:  压阻2  float32 big-endian (V)
 *   12-15: 压阻3  float32 big-endian (V)
 *   16-19: 压电1  float32 big-endian (V)
 *   20-23: 压电2  float32 big-endian (V)
 *   24-27: 压电3  float32 big-endian (V)
 *   28-29: X轴角度 int16 big-endian → /100 = °
 *   30-31: Y轴角度 int16 big-endian → /100 = °
 *   32-33: Z轴角度 int16 big-endian → /100 = °
 *   34-35: X加速度 int16 big-endian
 *   36-37: Y加速度 int16 big-endian
 *   38-39: Z加速度 int16 big-endian
 *
 * 启停帧 (指令=0x02, n=0x01):
 *   4: 0x01=启动 / 0x00=停止
 */

export interface PenSensorFrame {
  timestamp: number
  pr1: number; pr2: number; pr3: number
  pe1: number; pe2: number; pe3: number
  angleX: number; angleY: number; angleZ: number
  accelX: number; accelY: number; accelZ: number
}

export type PenConnectionState = 'idle' | 'scanning' | 'connecting' | 'connected' | 'disconnected'

const PEN_DEVICE_NAME = 'GX-PD001'

const CMD_DATA_UPLOAD = 0x01
const CMD_START_STOP = 0x02

// ── CRC-8 (poly 0x07, init 0x00) ──
function crc8(data: Uint8Array): number {
  let crc = 0x00
  for (const byte of data) {
    crc ^= byte
    for (let i = 0; i < 8; i++) {
      if (crc & 0x80) {
        crc = ((crc << 1) ^ 0x07) & 0xFF
      } else {
        crc = (crc << 1) & 0xFF
      }
    }
  }
  return crc
}

/**
 * 构建启停帧 (7 字节，不含 CRC)
 *
 * pjstest 验证：笔端只认 AA D1 02 01 01/00 0D 0A 的 7 字节格式，
 * 带 CRC 的 8 字节指令无法被识别。
 */
function buildStartStopFrame(start: boolean): Uint8Array {
  const frame = new Uint8Array(7)
  frame[0] = 0xAA
  frame[1] = 0xD1
  frame[2] = CMD_START_STOP
  frame[3] = 0x01
  frame[4] = start ? 0x01 : 0x00
  frame[5] = 0x0D
  frame[6] = 0x0A
  return frame
}

/**
 * 解析一帧数据上传报文 payload (36 字节)
 */
function parseDataFrame(view: DataView, byteOffset: number = 0): PenSensorFrame {
  const off = byteOffset

  const pr1 = view.getFloat32(off, false)
  const pr2 = view.getFloat32(off + 4, false)
  const pr3 = view.getFloat32(off + 8, false)
  const pe1 = view.getFloat32(off + 12, false)
  const pe2 = view.getFloat32(off + 16, false)
  const pe3 = view.getFloat32(off + 20, false)

  const angleX = view.getInt16(off + 24, false) / 100
  const angleY = view.getInt16(off + 26, false) / 100
  const angleZ = view.getInt16(off + 28, false) / 100

  const accelX = view.getInt16(off + 30, false)
  const accelY = view.getInt16(off + 32, false)
  const accelZ = view.getInt16(off + 34, false)

  return {
    timestamp: performance.now(),
    pr1, pr2, pr3,
    pe1, pe2, pe3,
    angleX, angleY, angleZ,
    accelX, accelY, accelZ,
  }
}

export class PenBleService {
  private device: BluetoothDevice | null = null
  private server: BluetoothRemoteGATTServer | null = null

  /** TX 特征值 (notify) — 接收笔上传的数据 */
  private txChar: BluetoothRemoteGATTCharacteristic | null = null
  /** RX 特征值 (write / writeWithoutResponse) — 向笔发送指令 */
  private rxChar: BluetoothRemoteGATTCharacteristic | null = null
  /** RX 写入模式 */
  private rxWriteWithResponse = false

  private notifyHandler: ((e: Event) => void) | null = null

  private byteBuffer: number[] = []
  private readonly MAX_BUFFER = 8192

  private frameCallback: ((frame: PenSensorFrame) => void) | null = null
  private _state: PenConnectionState = 'idle'
  private stateListeners: Array<(s: PenConnectionState) => void> = []

  get state(): PenConnectionState {
    return this._state
  }

  private setState(s: PenConnectionState) {
    this._state = s
    this.stateListeners.forEach((fn) => fn(s))
  }

  onStateChange(fn: (s: PenConnectionState) => void) {
    this.stateListeners.push(fn)
  }

  onFrame(fn: (frame: PenSensorFrame) => void) {
    this.frameCallback = fn
  }

  /**
   * 扫描并连接智能笔
   *
   * 自动适配两种 BLE 串口模式：
   * - 分离式：TX (notify) 和 RX (write) 是两个不同特征值
   * - 合并式：同一特征值同时支持 notify + write
   */
  async connect(deviceName: string = PEN_DEVICE_NAME): Promise<string> {
    if (!('bluetooth' in navigator)) {
      throw new Error('当前浏览器不支持 Web Bluetooth API，请使用 Chrome/Edge')
    }

    try {
      this.setState('scanning')

      const options: RequestDeviceOptions = {
        filters: [
          { name: deviceName },
          { namePrefix: deviceName },
        ],
        optionalServices: [
          '0000ffe0-0000-1000-8000-00805f9b34fb',
          '974cbe30-3e83-465e-acde-6f92fe712134',
          '11110100-0000-0000-0000-00000000ffff',
          0xfff0, 0xffe0, 0x180a,
          '4fafc201-1fb5-459e-8fcc-c5c9c331914b',
          '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
        ],
      }

      this.device = await navigator.bluetooth.requestDevice(options)
      const actualName = this.device.name || '(未知)'

      if (!this.device.gatt) {
        throw new Error('设备不支持 GATT')
      }

      this.setState('connecting')
      this.server = await this.device.gatt.connect()

      // 扫描所有特征值，分别找 TX (notify) 和 RX (write)
      // 优先在同一 service 内配对
      let txServiceUuid: string | null = null

      const services = await this.server.getPrimaryServices()
      for (const svc of services) {
        try {
          const chars = await svc.getCharacteristics()
          for (const char of chars) {
            const props = char.properties

            if (props.notify && !this.txChar) {
              this.txChar = char
              txServiceUuid = svc.uuid
            }
          }
        } catch { /* 继续 */ }
      }

      if (!this.txChar) {
        throw new Error('未找到支持 notify 的特征值')
      }

      // 在 TX 所在的 service 中优先找 RX
      if (txServiceUuid) {
        try {
          const svc = await this.server.getPrimaryService(txServiceUuid)
          const chars = await svc.getCharacteristics()
          for (const char of chars) {
            const props = char.properties
            if (!this.rxChar && props.write) {
              this.rxChar = char
              this.rxWriteWithResponse = true
            }
            if (!this.rxChar && props.writeWithoutResponse) {
              this.rxChar = char
              this.rxWriteWithResponse = false
            }
            // 如果 TX 特征本身也支持 write，直接用
            if (char === this.txChar && (props.write || props.writeWithoutResponse)) {
              this.rxChar = char
              this.rxWriteWithResponse = props.write
            }
          }
        } catch { /* 继续 */ }
      }

      // 兜底：全局搜索 RX
      if (!this.rxChar) {
        for (const svc of services) {
          try {
            const chars = await svc.getCharacteristics()
            for (const char of chars) {
              const props = char.properties
              if (!this.rxChar && props.write) {
                this.rxChar = char
                this.rxWriteWithResponse = true
              }
              if (!this.rxChar && props.writeWithoutResponse) {
                this.rxChar = char
                this.rxWriteWithResponse = false
              }
            }
          } catch { /* 继续 */ }
        }
      }

      console.log(
        `[PenBLE] TX: ${this.txChar.uuid} (notify) | RX: ${this.rxChar?.uuid ?? 'N/A'} ` +
        `(${this.rxChar ? (this.rxWriteWithResponse ? 'write' : 'writeWithoutResponse') : 'N/A'})`
      )

      this.setState('connected')
      return actualName
    } catch (err: any) {
      this.setState('disconnected')
      throw err
    }
  }

  /**
   * 从字节缓冲区中提取完整帧
   */
  private extractFrames(): void {
    while (this.byteBuffer.length >= 7) {
      // 搜索帧头 AA D1
      let headerIdx = -1
      for (let i = 0; i <= this.byteBuffer.length - 2; i++) {
        if (this.byteBuffer[i] === 0xAA && this.byteBuffer[i + 1] === 0xD1) {
          headerIdx = i
          break
        }
      }

      if (headerIdx === -1) {
        if (this.byteBuffer.length > 2) {
          this.byteBuffer.splice(0, this.byteBuffer.length - 1)
        }
        return
      }

      if (headerIdx > 0) {
        this.byteBuffer.splice(0, headerIdx)
      }

      if (this.byteBuffer.length < 7) return

      const cmd = this.byteBuffer[2]
      const payloadLen = this.byteBuffer[3]
      if (payloadLen === undefined) {
        this.byteBuffer.splice(0, 2)
        continue
      }
      const totalFrameLen = 2 + 1 + 1 + payloadLen + 1 + 2

      if (this.byteBuffer.length < totalFrameLen) return

      // 验证帧尾 0D 0A
      const tailIdx = totalFrameLen - 2
      if (this.byteBuffer[tailIdx] !== 0x0D || this.byteBuffer[tailIdx + 1] !== 0x0A) {
        this.byteBuffer.splice(0, 2)
        continue
      }

      const frameBytes = this.byteBuffer.splice(0, totalFrameLen)

      // CRC 验证
      const crcIdx = totalFrameLen - 3
      const crcExpected = frameBytes[crcIdx]
      if (crcExpected === undefined) continue
      const crcInput = frameBytes.slice(2, 2 + 1 + 1 + payloadLen)
      const crcActual = crc8(new Uint8Array(crcInput))
      if (crcExpected !== crcActual) {
        console.warn(`[PenBLE] CRC mismatch: expected 0x${crcExpected.toString(16)}, got 0x${crcActual.toString(16)}`)
        continue
      }

      if (cmd !== CMD_DATA_UPLOAD) continue

      try {
        const payloadView = new DataView(
          new Uint8Array(frameBytes.slice(4, 4 + payloadLen)).buffer
        )
        const frame = parseDataFrame(payloadView)
        this.frameCallback?.(frame)
      } catch (err) {
        console.warn('[PenBLE] Frame parse error:', err)
      }
    }
  }

  /** 向笔写入指令 (自动选择 writeWithResponse / writeWithoutResponse) */
  private async writeCommand(data: Uint8Array): Promise<void> {
    if (!this.rxChar) return
    const bytes = Array.from(data).map(b => b.toString(16).padStart(2, '0')).join(' ')
    console.log(`[PenBLE] → write [${bytes}] to ${this.rxChar.uuid} (${this.rxWriteWithResponse ? 'with' : 'without'} response)`)
    try {
      if (this.rxWriteWithResponse) {
        await this.rxChar.writeValue(data.buffer as ArrayBuffer)
      } else {
        await this.rxChar.writeValueWithoutResponse(data.buffer as ArrayBuffer)
      }
      console.log(`[PenBLE] → write OK`)
    } catch (err: any) {
      console.warn(`[PenBLE] → write FAILED:`, err.message || err)
      throw err
    }
  }

  /**
   * 启动数据采集
   */
  async startCollection(): Promise<void> {
    if (!this.txChar) throw new Error('未连接设备')

    this.byteBuffer = []

    // 清理旧监听
    if (this.notifyHandler && this.txChar) {
      this.txChar.removeEventListener('characteristicvaluechanged', this.notifyHandler)
    }

    this.notifyHandler = (e: any) => {
      const dataView: DataView = e.target.value
      if (dataView?.buffer instanceof ArrayBuffer) {
        const bytes = new Uint8Array(dataView.buffer)
        this.byteBuffer.push(...Array.from(bytes))

        if (this.byteBuffer.length > this.MAX_BUFFER) {
          this.byteBuffer.splice(0, this.byteBuffer.length - this.MAX_BUFFER)
        }

        this.extractFrames()
      }
    }

    this.txChar.addEventListener('characteristicvaluechanged', this.notifyHandler)
    await this.txChar.startNotifications()

    // 发送启动指令 (如果有 RX 特征值)
    if (this.rxChar) {
      try {
        await this.writeCommand(buildStartStopFrame(true))
      } catch { /* write 失败不影响接收，笔可能 auto-transmit */ }
    }
  }

  /**
   * 停止采集
   */
  async stopCollection(): Promise<void> {
    if (!this.txChar) return

    // 先发停止指令 (如果有 RX 特征值)
    if (this.rxChar) {
      try {
        await this.writeCommand(buildStartStopFrame(false))
      } catch { /* write 失败不影响后续清理 */ }
    }

    // 停止通知 — 这是真正阻断数据接收的关键操作
    try {
      await this.txChar.stopNotifications()
    } catch { /* ignore */ }

    // 移除事件监听
    if (this.notifyHandler) {
      this.txChar.removeEventListener('characteristicvaluechanged', this.notifyHandler)
      this.notifyHandler = null
    }

    this.byteBuffer = []
  }

  /**
   * 断开连接
   */
  async disconnect(): Promise<void> {
    try {
      await this.stopCollection()
    } catch { /* ignore */ }

    if (this.server) {
      try {
        this.server.disconnect()
      } catch { /* ignore */ }
    }

    this.device = null
    this.server = null
    this.txChar = null
    this.rxChar = null
    this.setState('disconnected')
  }
}

/** 单例 */
export const penBle = new PenBleService()
