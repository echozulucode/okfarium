# Native Windows driver for the isolated OKFarium test process.
param(
  [Parameter(Mandatory)][int]$AppProcess,
  [Parameter(Mandatory)][ValidateSet('Dismiss','Choose')][string]$Action
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MenuTest {
 delegate bool EnumProc(IntPtr hwnd, IntPtr context);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr context);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr wnd, out int pid);
 [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint time, out IntPtr result);
 [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetMenuString(IntPtr menu, uint item, StringBuilder text, int size, uint flags);
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int l,t,r,b; }
 [StructLayout(LayoutKind.Sequential)] struct Pt { public int x,y; }
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")] static extern bool GetMenuItemRect(IntPtr wnd, IntPtr menu, uint item, out Rect rect);
 [DllImport("user32.dll")] static extern bool GetCursorPos(out Pt point);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pt point);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr info);
 public static bool ClickItem(IntPtr popup, int pid) {
  if(popup==IntPtr.Zero || FindPopup(pid)!=popup) throw new Exception("Popup changed");
  IntPtr menu;
  if(SendMessageTimeout(popup,0x01E1,IntPtr.Zero,IntPtr.Zero,2,250,out menu)==IntPtr.Zero) return false;
  Rect rect;
  if(!GetMenuItemRect(IntPtr.Zero,menu,0,out rect)) throw new Exception("Item rectangle unavailable");
  var pt=new Pt{x=(rect.l+rect.r)/2,y=(rect.t+rect.b)/2};
  if(WindowFromPoint(pt)!=popup) throw new Exception("Point outside expected popup: "+pt.x+","+pt.y+"; hwnd="+WindowFromPoint(pt)+" expected="+popup);
  Pt prior;
  if(!GetCursorPos(out prior) || !SetCursorPos(pt.x,pt.y)) return false;
  try {
   System.Threading.Thread.Sleep(160);
   Pt current;
   if(!GetCursorPos(out current) || current.x!=pt.x || current.y!=pt.y ||
      WindowFromPoint(pt)!=popup || !IsWindowVisible(popup)) return false;
   int foreground; GetWindowThreadProcessId(GetForegroundWindow(), out foreground);
   if(foreground!=pid) return false;
   mouse_event(2,0,0,0,UIntPtr.Zero);
   System.Threading.Thread.Sleep(45);
   mouse_event(4,0,0,0,UIntPtr.Zero);
   for(int i=0;i<20 && IsWindowVisible(popup);i++) System.Threading.Thread.Sleep(40);
   if(IsWindowVisible(popup)) return false;
   return true;
  } finally {
   Pt now;
   if(GetCursorPos(out now) && now.x==pt.x && now.y==pt.y) SetCursorPos(prior.x,prior.y);
  }
 }
 public static IntPtr FindPopup(int pid) {
  IntPtr popup = IntPtr.Zero;
  EnumWindows(delegate(IntPtr window, IntPtr ctx) {
   int owner; GetWindowThreadProcessId(window, out owner);
   if(owner != pid || !IsWindowVisible(window)) return true;
   var name = new StringBuilder(40);
   GetClassName(window, name, name.Capacity);
   if(name.ToString() != "#32768") return true;
   // MN_GETHMENU returns the HMENU for this verified Windows popup.
   IntPtr menu;
   if(SendMessageTimeout(window, 0x01E1, IntPtr.Zero, IntPtr.Zero, 2, 250, out menu)==IntPtr.Zero || menu==IntPtr.Zero) return true;
   if(GetMenuItemCount(menu)!=1) return true;
   var label=new StringBuilder(128);
   GetMenuString(menu, 0, label, label.Capacity, 0x0400);
   if(label.ToString()!="Remove from library") return true;
   popup=window;
   return false;
  }, IntPtr.Zero);
  return popup;
 }
}
"@
[void][MenuTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
$popup=[IntPtr]::Zero
for($i=0;$i -lt 32 -and $popup -eq [IntPtr]::Zero;$i++){
 $popup=[MenuTest]::FindPopup($AppProcess)
 if($popup -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 200}
}
if($popup -eq [IntPtr]::Zero){throw 'No native Windows popup owned by the test app with the expected single action.'}
$ownerId=0
[void][MenuTest]::GetWindowThreadProcessId([MenuTest]::GetForegroundWindow(),[ref]$ownerId)
if($ownerId -ne $AppProcess){throw 'Focus moved away from the isolated app; refusing to send keys.'}
if($Action -eq 'Choose'){
 if(![MenuTest]::ClickItem($popup,$AppProcess)){throw 'Verified menu item was no longer clickable.'}
}else{
 [Windows.Forms.SendKeys]::SendWait('{ESC}')
}
"PASS: Remove from library ($Action)"
