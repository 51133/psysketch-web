package com.yourname.handwriting;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(android.os.Bundle savedInstanceState) {
    registerPlugin(PenBlePlugin.class);
    super.onCreate(savedInstanceState);
  }
}
