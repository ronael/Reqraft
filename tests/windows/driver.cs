// The hands and eyes of the Windows suite (native.test.ts).
//
// It presses real keys, clicks for real, reads the real clipboard, and opens
// the windows Requigami is tried on. One request per line on stdin, one answer
// per line on stdout, in JSON: driver.ts is the other side.
//
// Compiled when the suite starts, by the C# compiler that ships with Windows.
// That compiler stops at C# 5: no string interpolation, no `?.`, no `nameof`.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class Driver
{
    private delegate object Command(Request request);

    private static readonly Dictionary<string, Command> Commands = new Dictionary<string, Command>
    {
        // On the interface thread: the suite's own windows, and the clipboard.
        { "open", OnInterfaceThread(Fields.Open) },
        { "field", OnInterfaceThread(Fields.Read) },
        { "select", OnInterfaceThread(Fields.Select) },
        { "keepClipboard", OnInterfaceThread(SystemClipboard.Keep) },
        { "giveClipboardBack", OnInterfaceThread(SystemClipboard.GiveBack) },
        { "readClipboard", OnInterfaceThread(SystemClipboard.Read) },
        { "writeClipboard", OnInterfaceThread(SystemClipboard.Write) },
        // On the request thread: these wait, and the windows above must go on
        // answering the keys meanwhile.
        { "launch", Hands.Launch },
        { "press", Hands.Press },
        { "type", Hands.Type },
        { "click", Hands.Click },
        { "activate", Hands.Activate },
        { "foreground", Eyes.Foreground },
        { "find", Eyes.Find },
        { "focusedElement", Eyes.FocusedElement },
        { "screenshot", Eyes.Screenshot },
        { "minimize", Eyes.Minimize },
        { "close", Eyes.Close },
    };

    private static Control interfaceThread;

    [STAThread]
    private static void Main()
    {
        // Real pixels everywhere, whatever the scale of the screen.
        Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
        interfaceThread = new Control();
        interfaceThread.CreateControl();

        var requests = new Thread(AnswerRequests);
        requests.IsBackground = true;
        requests.Start();
        Application.Run();
    }

    private static Command OnInterfaceThread(Command command)
    {
        return delegate(Request request) { return interfaceThread.Invoke(command, request); };
    }

    private static void AnswerRequests()
    {
        var utf8 = new UTF8Encoding(false);
        var json = new JavaScriptSerializer();
        json.MaxJsonLength = int.MaxValue;
        var input = new StreamReader(Console.OpenStandardInput(), utf8);
        var output = new StreamWriter(Console.OpenStandardOutput(), utf8);
        output.AutoFlush = true;
        try
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                var request = new Request(json.Deserialize<Dictionary<string, object>>(line));
                output.WriteLine(json.Serialize(Answer(request)));
            }
        }
        catch (IOException)
        {
            // The suite was stopped while an answer was on its way.
        }
        // The suite is gone, and the windows go with it.
        Environment.Exit(0);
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
            answer["error"] = failure.GetBaseException().Message;
        }
        return answer;
    }
}

internal sealed class Request
{
    private readonly Dictionary<string, object> values;

    public Request(Dictionary<string, object> values)
    {
        this.values = values;
    }

    public bool Has(string name)
    {
        return values.ContainsKey(name) && values[name] != null;
    }

    public string Text(string name)
    {
        return Has(name) ? (string)values[name] : null;
    }

    public int Number(string name)
    {
        return Has(name) ? Convert.ToInt32(values[name]) : 0;
    }

    public bool Flag(string name)
    {
        return Has(name) && (bool)values[name];
    }

    public IntPtr Window
    {
        get { return new IntPtr(Convert.ToInt64(values["window"])); }
    }
}

/// <summary>The windows Requigami reads from and pastes into.</summary>
internal static class Fields
{
    private static readonly Dictionary<IntPtr, Control> Opened = new Dictionary<IntPtr, Control>();

    /// <summary>
    /// "classic" is a standard Windows text box, which UI Automation reads.
    /// "slow" is a field that draws its own text: UI Automation finds nothing
    /// in it, and it answers Ctrl+C and Ctrl+V late, like a heavy application.
    /// </summary>
    public static object Open(Request request)
    {
        Control field;
        if (request.Text("kind") == "slow")
        {
            field = new SlowField(request.Number("copyDelay"), request.Number("pasteDelay"));
        }
        else
        {
            var box = new TextBox();
            box.Multiline = true;
            box.AcceptsReturn = true;
            box.HideSelection = false;
            box.MaxLength = 0;
            box.ReadOnly = request.Flag("readOnly");
            box.ScrollBars = ScrollBars.Vertical;
            field = box;
        }
        field.Dock = DockStyle.Fill;
        field.Font = new Font("Segoe UI", 11);
        field.Text = request.Text("text");

        var form = new Form();
        form.Text = request.Text("title");
        form.StartPosition = FormStartPosition.Manual;
        form.Bounds = new Rectangle(request.Number("left"), request.Number("top"), 900, 420);
        form.Controls.Add(field);
        form.Show();
        var window = form.Handle;
        Opened[window] = field;
        form.FormClosed += delegate { Opened.Remove(window); };
        return window.ToInt64();
    }

    public static object Read(Request request)
    {
        return Opened[request.Window].Text;
    }

    /// <summary>The whole text, or nothing.</summary>
    public static object Select(Request request)
    {
        var field = Opened[request.Window];
        var length = request.Text("what") == "all" ? field.Text.Length : 0;
        var box = field as TextBox;
        if (box != null) box.Select(0, length);
        else ((SlowField)field).Selected = length > 0;
        return null;
    }
}

internal sealed class SlowField : Control
{
    private readonly int copyDelay;
    private readonly int pasteDelay;
    private bool selected;

    public SlowField(int copyDelay, int pasteDelay)
    {
        this.copyDelay = copyDelay;
        this.pasteDelay = pasteDelay;
        BackColor = Color.White;
        // UserMouse: a click gives it the keyboard.
        SetStyle(ControlStyles.Selectable | ControlStyles.UserMouse | ControlStyles.ResizeRedraw, true);
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint, true);
    }

    public bool Selected
    {
        get { return selected; }
        set { selected = value; Invalidate(); }
    }

    protected override bool IsInputKey(Keys keyData)
    {
        return true;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyData == (Keys.Control | Keys.C)) After(copyDelay, Copy);
        else if (e.KeyData == (Keys.Control | Keys.V)) After(pasteDelay, Paste);
    }

    /// <summary>Any key typed over a selection replaces it, as everywhere.</summary>
    protected override void OnKeyPress(KeyPressEventArgs e)
    {
        base.OnKeyPress(e);
        if (char.IsControl(e.KeyChar) && e.KeyChar != '\r') return;
        Insert(e.KeyChar == '\r' ? "\r\n" : e.KeyChar.ToString());
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var background = selected ? SystemColors.Highlight : BackColor;
        var color = selected ? SystemColors.HighlightText : ForeColor;
        TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, color, background,
            TextFormatFlags.Left | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix);
    }

    private void Copy()
    {
        if (selected && Text.Length > 0) SystemClipboard.Put(new DataObject(DataFormats.UnicodeText, Text));
    }

    private void Paste()
    {
        Insert(Clipboard.GetText(TextDataFormat.UnicodeText));
    }

    private void Insert(string inserted)
    {
        Text = selected ? inserted : Text + inserted;
        Selected = false;
    }

    private static void After(int delay, Action action)
    {
        var timer = new System.Windows.Forms.Timer();
        timer.Interval = Math.Max(1, delay);
        timer.Tick += delegate
        {
            timer.Dispose();
            action();
        };
        timer.Start();
    }
}

internal static class SystemClipboard
{
    private static DataObject kept;

    /// <summary>What can be put back: text, rich text, HTML, files and images.</summary>
    public static object Keep(Request request)
    {
        kept = new DataObject();
        var current = Clipboard.GetDataObject();
        if (current == null) return null;
        var formats = new[]
        {
            DataFormats.UnicodeText, DataFormats.Rtf, DataFormats.Html, DataFormats.FileDrop, DataFormats.Bitmap
        };
        foreach (var format in formats)
        {
            var data = current.GetDataPresent(format) ? current.GetData(format) : null;
            if (data != null) kept.SetData(format, data);
        }
        return null;
    }

    public static object GiveBack(Request request)
    {
        if (kept == null) return null;
        if (kept.GetFormats().Length == 0) Clipboard.Clear();
        else Put(kept);
        return null;
    }

    public static object Read(Request request)
    {
        var content = new Dictionary<string, object>();
        content["text"] = Clipboard.ContainsText(TextDataFormat.UnicodeText)
            ? Clipboard.GetText(TextDataFormat.UnicodeText) : null;
        content["richText"] = Clipboard.ContainsText(TextDataFormat.Rtf);
        content["html"] = Clipboard.ContainsText(TextDataFormat.Html);
        var image = Clipboard.GetImage();
        content["image"] = image == null ? null : image.Width + "x" + image.Height;
        content["changes"] = Native.GetClipboardSequenceNumber();
        return content;
    }

    public static object Write(Request request)
    {
        var data = new DataObject();
        if (request.Has("text")) data.SetText(request.Text("text"), TextDataFormat.UnicodeText);
        if (request.Has("richText")) data.SetText(request.Text("richText"), TextDataFormat.Rtf);
        if (request.Has("image"))
        {
            var side = request.Number("image");
            var image = new Bitmap(side, side);
            using (var graphics = Graphics.FromImage(image)) graphics.Clear(Color.Teal);
            data.SetImage(image);
        }
        Put(data);
        return null;
    }

    /// <summary>Tried again for a second: another application may hold the clipboard.</summary>
    public static void Put(DataObject data)
    {
        Clipboard.SetDataObject(data, true, 20, 50);
    }
}

/// <summary>The keyboard and the mouse, as Windows receives them from a person.</summary>
internal static class Hands
{
    private static readonly Dictionary<string, ushort> NamedKeys = new Dictionary<string, ushort>
    {
        { "ctrl", 0x11 }, { "alt", 0x12 }, { "shift", 0x10 },
        { "enter", 0x0D }, { "escape", 0x1B }, { "tab", 0x09 }, { "space", 0x20 },
    };

    /// <summary>
    /// Starts a program as the desktop would. A process started by a tool often
    /// ignores Ctrl+C, and so do its children: a command would then survive a
    /// Ctrl+C that stops it in anyone else's terminal. And when that tool is made
    /// with Electron, VS Code can inherit the order to start without a window.
    /// </summary>
    public static object Launch(Request request)
    {
        Native.SetConsoleCtrlHandler(IntPtr.Zero, false);
        Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", null);
        using (Process.Start(request.Text("file"), request.Text("arguments"))) { }
        return null;
    }

    /// <summary>Several keys held together, such as "ctrl+alt+r", for `hold` milliseconds.</summary>
    public static object Press(Request request)
    {
        var codes = new List<ushort>();
        foreach (var name in request.Text("keys").Split('+')) codes.Add(KeyCode(name));
        var down = 0;
        try
        {
            foreach (var code in codes)
            {
                Key(code, 0, 0);
                down++;
                Thread.Sleep(15);
            }
            Thread.Sleep(request.Has("hold") ? request.Number("hold") : 60);
        }
        finally
        {
            // Whatever happens, no key stays down on someone's computer.
            while (down > 0) Key(codes[--down], 0, Native.KEYEVENTF_KEYUP);
        }
        return null;
    }

    public static object Type(Request request)
    {
        foreach (var character in request.Text("text"))
        {
            Key(0, character, Native.KEYEVENTF_UNICODE);
            Key(0, character, Native.KEYEVENTF_UNICODE | Native.KEYEVENTF_KEYUP);
            Thread.Sleep(3);
        }
        return null;
    }

    /// <summary>At a point counted from the top left corner of a window.</summary>
    public static object Click(Request request)
    {
        ClickIn(request.Window, request.Number("x"), request.Number("y"));
        return null;
    }

    /// <summary>
    /// Gives a window the keyboard the way a person does, with a click: Windows
    /// refuses the foreground to a program that asks for it from behind. The
    /// window goes above the others for that click only.
    /// </summary>
    public static object Activate(Request request)
    {
        var window = request.Window;
        if (Native.IsIconic(window)) Native.ShowWindow(window, Native.SW_RESTORE);
        Raise(window, Native.HWND_TOPMOST);
        try
        {
            Thread.Sleep(50);
            var bounds = Eyes.Bounds(window);
            ClickIn(window,
                request.Has("x") ? request.Number("x") : bounds.Width / 2,
                request.Has("y") ? request.Number("y") : bounds.Height / 2);
            for (var attempt = 0; attempt < 100; attempt++)
            {
                if (Native.GetForegroundWindow() == window) return null;
                Thread.Sleep(20);
            }
        }
        finally
        {
            Raise(window, Native.HWND_NOTOPMOST);
        }
        throw new InvalidOperationException("The click did not bring the window to the front.");
    }

    private static void ClickIn(IntPtr window, int x, int y)
    {
        var bounds = Eyes.Bounds(window);
        Native.SetCursorPos(bounds.Left + x, bounds.Top + y);
        Thread.Sleep(30);
        Mouse(Native.MOUSEEVENTF_LEFTDOWN);
        Thread.Sleep(30);
        Mouse(Native.MOUSEEVENTF_LEFTUP);
    }

    private static void Raise(IntPtr window, IntPtr order)
    {
        Native.SetWindowPos(window, order, 0, 0, 0, 0,
            Native.SWP_NOSIZE | Native.SWP_NOMOVE | Native.SWP_NOACTIVATE);
    }

    private static ushort KeyCode(string name)
    {
        if (NamedKeys.ContainsKey(name)) return NamedKeys[name];
        // A letter or a digit: Windows numbers those keys after their character.
        if (name.Length == 1 && char.IsLetterOrDigit(name[0])) return char.ToUpperInvariant(name[0]);
        throw new ArgumentException("Unknown key: " + name);
    }

    private static void Key(ushort code, ushort character, uint flags)
    {
        var input = new Native.INPUT();
        input.type = Native.INPUT_KEYBOARD;
        input.data.keyboard.wVk = code;
        input.data.keyboard.wScan = code == 0 ? character : (ushort)Native.MapVirtualKey(code, 0);
        input.data.keyboard.dwFlags = flags;
        Send(input);
    }

    private static void Mouse(uint flags)
    {
        var input = new Native.INPUT();
        input.type = Native.INPUT_MOUSE;
        input.data.mouse.dwFlags = flags;
        Send(input);
    }

    private static void Send(Native.INPUT input)
    {
        if (Native.SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Native.INPUT))) != 1)
        {
            throw new InvalidOperationException("Windows refused the simulated key or click.");
        }
    }
}

internal static class Eyes
{
    public static object Foreground(Request request)
    {
        return Describe(Native.GetForegroundWindow());
    }

    /// <summary>The visible windows with this text in their title.</summary>
    public static object Find(Request request)
    {
        var title = request.Text("title");
        var found = new List<object>();
        Native.EnumWindows(delegate(IntPtr window, IntPtr unused)
        {
            if (Native.IsWindowVisible(window) && Title(window).Contains(title)) found.Add(Describe(window));
            return true;
        }, IntPtr.Zero);
        return found;
    }

    /// <summary>What UI Automation says of the element that has the keyboard.</summary>
    public static object FocusedElement(Request request)
    {
        var element = AutomationElement.FocusedElement;
        object pattern;
        var readable = element.TryGetCurrentPattern(TextPattern.Pattern, out pattern);
        var selected = 0;
        if (readable)
        {
            foreach (var range in ((TextPattern)pattern).GetSelection()) selected += range.GetText(-1).Length;
        }
        var description = new Dictionary<string, object>();
        description["className"] = element.Current.ClassName;
        description["controlType"] = element.Current.ControlType.ProgrammaticName;
        description["readable"] = readable;
        description["selectedLength"] = selected;
        return description;
    }

    /// <summary>One window only: the rest of the screen belongs to its owner.</summary>
    public static object Screenshot(Request request)
    {
        var bounds = Bounds(request.Window);
        using (var image = new Bitmap(bounds.Width, bounds.Height))
        {
            using (var graphics = Graphics.FromImage(image))
            {
                graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
            }
            image.Save(request.Text("path"), ImageFormat.Png);
        }
        return null;
    }

    public static object Minimize(Request request)
    {
        Native.ShowWindow(request.Window, Native.SW_MINIMIZE);
        return null;
    }

    public static object Close(Request request)
    {
        Native.PostMessage(request.Window, Native.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        return null;
    }

    public static Rectangle Bounds(IntPtr window)
    {
        Native.RECT bounds;
        if (!Native.GetWindowRect(window, out bounds)) throw new InvalidOperationException("The window is gone.");
        return Rectangle.FromLTRB(bounds.left, bounds.top, bounds.right, bounds.bottom);
    }

    private static object Describe(IntPtr window)
    {
        if (window == IntPtr.Zero) return null;
        uint process;
        Native.GetWindowThreadProcessId(window, out process);
        var name = new StringBuilder(256);
        Native.GetClassName(window, name, name.Capacity);
        var description = new Dictionary<string, object>();
        description["window"] = window.ToInt64();
        description["process"] = process;
        description["title"] = Title(window);
        description["className"] = name.ToString();
        description["bounds"] = Edges(Bounds(window));
        description["workArea"] = Edges(Screen.FromHandle(window).WorkingArea);
        return description;
    }

    private static object Edges(Rectangle rectangle)
    {
        var edges = new Dictionary<string, object>();
        edges["left"] = rectangle.Left;
        edges["top"] = rectangle.Top;
        edges["right"] = rectangle.Right;
        edges["bottom"] = rectangle.Bottom;
        return edges;
    }

    private static string Title(IntPtr window)
    {
        var title = new StringBuilder(512);
        Native.GetWindowText(window, title, title.Capacity);
        return title.ToString();
    }
}

internal static class Native
{
    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const int SW_MINIMIZE = 6;
    public const int SW_RESTORE = 9;
    public const uint WM_CLOSE = 0x0010;
    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

    public delegate bool WindowVisitor(IntPtr window, IntPtr parameter);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int left;
        public int top;
        public int right;
        public int bottom;
    }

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

    [DllImport("kernel32.dll")]
    public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr context);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint count, INPUT[] inputs, int size);

    [DllImport("user32.dll")]
    public static extern uint MapVirtualKey(uint code, uint mapping);

    [DllImport("user32.dll")]
    public static extern uint GetClipboardSequenceNumber();

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr window, StringBuilder title, int capacity);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr window, out RECT bounds);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr window, IntPtr order, int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr window, int command);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
