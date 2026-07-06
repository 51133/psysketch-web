package com.yourname.handwriting;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@CapacitorPlugin(name = "PenBle")
public class PenBlePlugin extends Plugin {
  private static final String DEFAULT_NAME = "GX-PD001";
  private static final int REQUEST_BLE_PERMISSIONS = 4201;
  private static final UUID CLIENT_CONFIG = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private BluetoothAdapter adapter;
  private BluetoothLeScanner scanner;
  private BluetoothGatt gatt;
  private BluetoothGattCharacteristic notifyChar;
  private BluetoothGattCharacteristic writeChar;
  private PluginCall pendingConnectCall;
  private String targetName = DEFAULT_NAME;
  private boolean collecting = false;
  private final List<byte[]> pendingPackets = new ArrayList<>();
  private boolean flushScheduled = false;

  @Override
  public void load() {
    BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
    if (manager != null) {
      adapter = manager.getAdapter();
    }
  }

  @PluginMethod
  public void isAvailable(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("available", adapter != null && adapter.isEnabled());
    call.resolve(ret);
  }

  @PluginMethod
  public void connect(PluginCall call) {
    targetName = call.getString("deviceName", DEFAULT_NAME);
    if (adapter == null || !adapter.isEnabled()) {
      call.reject("蓝牙未开启或设备不支持蓝牙");
      return;
    }
    if (!hasBlePermissions()) {
      pendingConnectCall = call;
      ActivityCompat.requestPermissions(getActivity(), requiredPermissions(), REQUEST_BLE_PERMISSIONS);
      return;
    }
    startScan(call);
  }

  @PluginMethod
  public void startCollection(PluginCall call) {
    if (gatt == null || notifyChar == null) {
      call.reject("未连接智能笔");
      return;
    }
    synchronized (pendingPackets) {
      pendingPackets.clear();
      flushScheduled = false;
    }
    collecting = true;
    if (writeChar != null) {
      writeChar.setValue(buildStartStopFrame(true));
      writeCharacteristic(writeChar);
    }
    call.resolve();
  }

  @PluginMethod
  public void stopCollection(PluginCall call) {
    collecting = false;
    synchronized (pendingPackets) {
      pendingPackets.clear();
      flushScheduled = false;
    }
    if (gatt != null && writeChar != null) {
      writeChar.setValue(buildStartStopFrame(false));
      writeCharacteristic(writeChar);
    }
    call.resolve();
  }

  @PluginMethod
  public void disconnect(PluginCall call) {
    disconnectGatt();
    call.resolve();
  }

  @Override
  protected void handleRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.handleRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode != REQUEST_BLE_PERMISSIONS || pendingConnectCall == null) return;
    PluginCall call = pendingConnectCall;
    pendingConnectCall = null;
    if (!hasBlePermissions()) {
      call.reject("蓝牙权限未授予");
      return;
    }
    startScan(call);
  }

  private void startScan(PluginCall call) {
    scanner = adapter.getBluetoothLeScanner();
    if (scanner == null) {
      call.reject("无法启动BLE扫描");
      return;
    }
    pendingConnectCall = call;
    ScanFilter nameFilter = new ScanFilter.Builder().setDeviceName(targetName).build();
    ScanSettings settings = new ScanSettings.Builder()
      .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
      .build();
    scanner.startScan(java.util.Collections.singletonList(nameFilter), settings, scanCallback);
    mainHandler.postDelayed(() -> {
      if (pendingConnectCall == call) {
        stopScan();
        pendingConnectCall = null;
        call.reject("未扫描到智能笔: " + targetName);
      }
    }, 12000);
  }

  private final ScanCallback scanCallback = new ScanCallback() {
    @Override
    public void onScanResult(int callbackType, ScanResult result) {
      BluetoothDevice device = result.getDevice();
      String name = getDeviceName(device);
      if (name != null && (name.equals(targetName) || name.startsWith(targetName))) {
        stopScan();
        if (pendingConnectCall == null) return;
        notifyState("connecting");
        device.connectGatt(getContext(), false, gattCallback, BluetoothDevice.TRANSPORT_LE);
      }
    }

    @Override
    public void onScanFailed(int errorCode) {
      if (pendingConnectCall != null) {
        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        call.reject("BLE扫描失败: " + errorCode);
      }
    }
  };

  private final BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
    @Override
    public void onConnectionStateChange(BluetoothGatt bluetoothGatt, int status, int newState) {
      if (newState == BluetoothProfile.STATE_CONNECTED) {
        gatt = bluetoothGatt;
        notifyState("connecting");
        bluetoothGatt.discoverServices();
      } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
        disconnectGatt();
        notifyState("disconnected");
      }
    }

    @Override
    public void onServicesDiscovered(BluetoothGatt bluetoothGatt, int status) {
      if (status != BluetoothGatt.GATT_SUCCESS) {
        rejectPendingConnect("服务发现失败: " + status);
        return;
      }

      notifyChar = null;
      writeChar = null;
      for (BluetoothGattService service : bluetoothGatt.getServices()) {
        for (BluetoothGattCharacteristic characteristic : service.getCharacteristics()) {
          int props = characteristic.getProperties();
          if (notifyChar == null && (props & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0) {
            notifyChar = characteristic;
          }
          if ((props & BluetoothGattCharacteristic.PROPERTY_WRITE) != 0 || (props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) {
            writeChar = characteristic;
          }
        }
      }

      if (notifyChar == null) {
        rejectPendingConnect("未找到notify特征值");
        return;
      }
      enableNotifications(bluetoothGatt, notifyChar);

      if (pendingConnectCall != null) {
        PluginCall call = pendingConnectCall;
        pendingConnectCall = null;
        JSObject ret = new JSObject();
        ret.put("name", getDeviceName(bluetoothGatt.getDevice()));
        call.resolve(ret);
      }
      notifyState("connected");
    }

    @Override
    public void onCharacteristicChanged(BluetoothGatt bluetoothGatt, BluetoothGattCharacteristic characteristic) {
      if (!collecting) return;
      emitBytes(characteristic.getValue());
    }

    @Override
    public void onCharacteristicChanged(BluetoothGatt bluetoothGatt, BluetoothGattCharacteristic characteristic, byte[] value) {
      if (!collecting) return;
      emitBytes(value);
    }
  };

  private void emitBytes(byte[] value) {
    if (value == null || !collecting) return;
    synchronized (pendingPackets) {
      if (!collecting) return;
      pendingPackets.add(value.clone());
      if (flushScheduled) return;
      flushScheduled = true;
    }
    mainHandler.postDelayed(this::flushPendingPackets, 10);
  }

  private void flushPendingPackets() {
    List<byte[]> packets;
    synchronized (pendingPackets) {
      if (!collecting) {
        pendingPackets.clear();
        flushScheduled = false;
        return;
      }
      packets = new ArrayList<>(pendingPackets);
      pendingPackets.clear();
      flushScheduled = false;
    }
    if (packets.isEmpty()) return;
    JSArray batch = new JSArray();
    for (byte[] packet : packets) {
      batch.put(toJsArray(packet));
    }
    JSObject ret = new JSObject();
    ret.put("bytesBatch", batch);
    notifyListeners("penBleData", ret);
  }

  private void enableNotifications(BluetoothGatt bluetoothGatt, BluetoothGattCharacteristic characteristic) {
    bluetoothGatt.setCharacteristicNotification(characteristic, true);
    BluetoothGattDescriptor descriptor = characteristic.getDescriptor(CLIENT_CONFIG);
    if (descriptor != null) {
      descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
      bluetoothGatt.writeDescriptor(descriptor);
    }
  }

  private void writeCharacteristic(BluetoothGattCharacteristic characteristic) {
    int props = characteristic.getProperties();
    if ((props & BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0) {
      characteristic.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
    } else {
      characteristic.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
    }
    gatt.writeCharacteristic(characteristic);
  }

  private void stopScan() {
    if (scanner != null) {
      try {
        scanner.stopScan(scanCallback);
      } catch (Exception ignored) {}
    }
  }

  private void disconnectGatt() {
    collecting = false;
    synchronized (pendingPackets) {
      pendingPackets.clear();
      flushScheduled = false;
    }
    stopScan();
    if (gatt != null) {
      try {
        gatt.disconnect();
        gatt.close();
      } catch (Exception ignored) {}
    }
    gatt = null;
    notifyChar = null;
    writeChar = null;
  }

  private boolean hasBlePermissions() {
    for (String permission : requiredPermissions()) {
      if (ContextCompat.checkSelfPermission(getContext(), permission) != PackageManager.PERMISSION_GRANTED) return false;
    }
    return true;
  }

  private String[] requiredPermissions() {
    List<String> permissions = new ArrayList<>();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      permissions.add(Manifest.permission.BLUETOOTH_SCAN);
      permissions.add(Manifest.permission.BLUETOOTH_CONNECT);
    } else {
      permissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
    }
    return permissions.toArray(new String[0]);
  }

  private String getDeviceName(BluetoothDevice device) {
    try {
      return device.getName();
    } catch (SecurityException e) {
      return null;
    }
  }

  private void rejectPendingConnect(String message) {
    if (pendingConnectCall != null) {
      PluginCall call = pendingConnectCall;
      pendingConnectCall = null;
      call.reject(message);
    }
  }

  private void notifyState(String state) {
    JSObject ret = new JSObject();
    ret.put("state", state);
    notifyListeners("penBleState", ret);
  }

  private JSArray toJsArray(byte[] bytes) {
    JSArray arr = new JSArray();
    if (bytes == null) return arr;
    for (byte b : bytes) {
      arr.put(b & 0xff);
    }
    return arr;
  }

  private byte[] buildStartStopFrame(boolean start) {
    return new byte[] { (byte) 0xAA, (byte) 0xD1, 0x02, 0x01, (byte) (start ? 0x01 : 0x00), 0x0D, 0x0A };
  }
}
