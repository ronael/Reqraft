/**
 * What the Windows helper runs (windows-helper.ts keeps it open).
 *
 * The work is in C#, close to the Windows functions it calls. PowerShell hosts
 * it because every supported Windows has it: no native module to build, sign
 * and ship. It is compiled once, when the helper starts, by the compiler that
 * comes with Windows, which stops at C# 5: no string interpolation, no `?.`, no
 * `nameof`.
 *
 * It must never own a window, even a hidden one. Windows sends some messages to
 * every window and waits for each answer, and this program spends its time
 * waiting for a question: it would hold up the applications that send them.
 * Hence no Windows Forms here, and `-Mta` where it starts: PowerShell's usual
 * mode may create such a window.
 */
const SOURCE = String.raw`using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public static class RequigamiHelper
{
    private static readonly Dictionary<string, Func<Request, object>> Commands =
        new Dictionary<string, Func<Request, object>>
        {
            { "source", Source },
            { "selection", Selection },
            { "press", Press },
            { "activate", Activate },
        };

    /// <summary>Shift, Ctrl, Alt and both Windows keys.</summary>
    private static readonly int[] ShortcutKeys = { 0x10, 0x11, 0x12, 0x5B, 0x5C };

    private static int requigami;

    public static void Serve(int requigamiProcess)
    {
        requigami = requigamiProcess;
        var utf8 = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        json.MaxJsonLength = int.MaxValue;
        var input = new StreamReader(Console.OpenStandardInput(), utf8);
        var output = new StreamWriter(Console.OpenStandardOutput(), utf8);
        output.AutoFlush = true;

        Task.Run((Action)LoadUiAutomation);
        output.WriteLine(json.Serialize(new Dictionary<string, object> { { "id", 0 } }));

        string line;
        while ((line = input.ReadLine()) != null)
        {
            var request = new Request(json.Deserialize<Dictionary<string, object>>(line));
            output.WriteLine(json.Serialize(Answer(request)));
            // The other application keeps what was read from it until it is
            // let go of here, and this process may now do nothing for hours.
            GC.Collect();
        }
    }

    private static Dictionary<string, object> Answer(Request request)
    {
        var answer = new Dictionary<string, object>();
        answer["id"] = request.Number("id");
        try
        {
            answer["result"] = Commands[request.Text("command")](request);
        }
        catch (Exception failure)
        {
            answer["error"] = failure.Message;
        }
        // After a key or a click sent from here, only this process may choose
        // the window in front. Without this, the capsule would open without the
        // keyboard, and Enter would go to the source application, over the
        // selection.
        Native.AllowSetForegroundWindow(requigami);
        return answer;
    }

    /// <summary>Now rather than at the first shortcut. On the desktop, which holds nobody's text.</summary>
    private static void LoadUiAutomation()
    {
        object pattern;
        AutomationElement.RootElement.TryGetCurrentPattern(TextPattern.Pattern, out pattern);
    }

    private static object Source(Request request)
    {
        WaitForShortcutKeys();
        var window = Native.GetForegroundWindow();
        if (window == IntPtr.Zero) return null;
        var process = ProcessOf(window);
        var windowClass = new StringBuilder(256);
        Native.GetClassName(window, windowClass, windowClass.Capacity);

        var source = new Dictionary<string, object>();
        source["process"] = process;
        using (var owner = Process.GetProcessById((int)process)) source["name"] = owner.ProcessName;
        source["window"] = window.ToInt64();
        source["windowClass"] = windowClass.ToString();
        return source;
    }

    /// <summary>
    /// The shortcut's keys may still be down, and Alt too when Enter accepts a
    /// result during the comparison. All of them have to be up: Ctrl+C and
    /// Ctrl+V would otherwise arrive as Ctrl+Alt+C and Ctrl+Alt+V, which type a
    /// character on many layouts. False when one of them is still down after two
    /// seconds.
    /// </summary>
    private static bool WaitForShortcutKeys()
    {
        var waited = Stopwatch.StartNew();
        while (Array.Exists(ShortcutKeys, IsDown))
        {
            if (waited.ElapsedMilliseconds >= 2000) return false;
            Thread.Sleep(10);
        }
        return true;
    }

    private static bool IsDown(int key)
    {
        return Native.GetAsyncKeyState(key) < 0;
    }

    /// <summary>
    /// The selected text, read without touching the clipboard. Null when the
    /// application does not expose it, as most Chromium and Electron windows:
    /// the capture copies instead. Read apart, because an application that hangs
    /// would never answer.
    /// </summary>
    private static object Selection(Request request)
    {
        var read = Task.Run(() => SelectedText());
        try
        {
            return read.Wait(request.Number("limit")) ? read.Result : null;
        }
        catch (AggregateException)
        {
            return null;
        }
    }

    private static string SelectedText()
    {
        var element = AutomationElement.FocusedElement;
        object pattern;
        if (element == null || !element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) return null;
        var text = new StringBuilder();
        foreach (var range in ((TextPattern)pattern).GetSelection()) text.Append(range.GetText(-1));
        return text.ToString();
    }

    /// <summary>
    /// In one go: a key typed at the same moment cannot slip in between.
    /// Nothing is pressed when a key of the shortcut is still down, nor when
    /// another window is in front: Alt+Tab brings it there just after Alt is
    /// released, which is what the wait ends with.
    /// </summary>
    private static object Press(Request request)
    {
        if (Array.Exists(ShortcutKeys, IsDown))
        {
            if (!WaitForShortcutKeys()) return "held";
            Thread.Sleep(100);
        }
        if (Native.GetForegroundWindow() != request.Window) return "elsewhere";
        var held = (ushort)request.Number("held");
        var pressed = (ushort)request.Number("pressed");
        var keys = new[]
        {
            Key(held, 0),
            Key(pressed, 0),
            Key(pressed, Native.KEYEVENTF_KEYUP),
            Key(held, Native.KEYEVENTF_KEYUP),
        };
        // Windows explains the refusal in the user's language.
        if (Send(keys) != keys.Length) throw new Win32Exception();
        return "pressed";
    }

    private static Native.INPUT Key(ushort code, uint flags)
    {
        var input = new Native.INPUT();
        input.type = Native.INPUT_KEYBOARD;
        input.data.keyboard.wVk = code;
        input.data.keyboard.wScan = (ushort)Native.MapVirtualKey(code, 0);
        // Without it, Insert is the 0 of the numeric keypad.
        input.data.keyboard.dwFlags = code == Native.VK_INSERT ? flags | Native.KEYEVENTF_EXTENDEDKEY : flags;
        return input;
    }

    private static uint Send(params Native.INPUT[] inputs)
    {
        return Native.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Native.INPUT)));
    }

    /// <summary>
    /// The exact window the text came from, or none: another window of the same
    /// application can be another conversation.
    /// </summary>
    private static object Activate(Request request)
    {
        var window = request.Window;
        // Once a window is closed, another application's can get its handle.
        if (ProcessOf(window) != request.Number("process") || !Native.IsWindowVisible(window)) return false;

        if (Native.IsIconic(window)) Native.ShowWindow(window, Native.SW_RESTORE);
        if (Native.GetForegroundWindow() != window)
        {
            TakeTurn();
            Native.SetForegroundWindow(window);
        }
        var waited = Stopwatch.StartNew();
        while (Native.GetForegroundWindow() != window)
        {
            if (waited.ElapsedMilliseconds >= request.Number("limit")) return false;
            Thread.Sleep(10);
        }
        return true;
    }

    /// <summary>Zero for a window that no longer exists.</summary>
    private static uint ProcessOf(IntPtr window)
    {
        uint process;
        Native.GetWindowThreadProcessId(window, out process);
        return process;
    }

    /// <summary>
    /// Windows lets a program change the window in front when it received the
    /// last key, or sent it. A mouse event that does nothing is enough.
    /// </summary>
    private static void TakeTurn()
    {
        var nothing = new Native.INPUT();
        nothing.type = Native.INPUT_MOUSE;
        Send(nothing);
    }
}

internal sealed class Request
{
    private readonly Dictionary<string, object> values;

    public Request(Dictionary<string, object> values)
    {
        this.values = values;
    }

    public string Text(string name)
    {
        return (string)values[name];
    }

    public int Number(string name)
    {
        return Convert.ToInt32(values[name]);
    }

    public IntPtr Window
    {
        get { return new IntPtr(Convert.ToInt64(values["window"])); }
    }
}

internal static class Native
{
    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const ushort VK_INSERT = 0x2D;
    public const int SW_RESTORE = 9;

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct InputData
    {
        [FieldOffset(0)] public MOUSEINPUT mouse;
        [FieldOffset(0)] public KEYBDINPUT keyboard;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT
    {
        public uint type;
        public InputData data;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool AllowSetForegroundWindow(int process);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int key);

    [DllImport("user32.dll")]
    public static extern uint MapVirtualKey(uint code, uint mapping);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint count, INPUT[] inputs, int size);
}`;

/** `requigamiProcess` is the one allowed to come to the front after a simulated key. */
export function windowsHelperProgram(requigamiProcess: number): string {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -IgnoreWarnings -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions -TypeDefinition @'
${SOURCE}
'@
[RequigamiHelper]::Serve(${String(requigamiProcess)})
`;
}
