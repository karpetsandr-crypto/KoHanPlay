// Принимает видео и звук с телефона: видео в виртуальную камеру softcam, звук в виртуальный кабель
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Program
{
    [DllImport("softcam.dll", CallingConvention = CallingConvention.Cdecl)] static extern IntPtr scCreateCamera(int w, int h, float fps);
    [DllImport("softcam.dll", CallingConvention = CallingConvention.Cdecl)] static extern void scSendFrame(IntPtr camera, IntPtr bits);

    [StructLayout(LayoutKind.Sequential)] struct WaveFormat { public short tag, channels; public int rate, bytes; public short align, bits, extra; }
    [StructLayout(LayoutKind.Sequential)] struct Header { public IntPtr data; public int length, recorded; public IntPtr user; public int flags, loops; public IntPtr next, reserved; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Caps { public short mid, pid; public int version; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public int formats; public short channels, reserved; public int support; }
    [DllImport("winmm.dll")] static extern int waveOutGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern int waveOutGetDevCapsW(IntPtr id, out Caps caps, int size);
    [DllImport("winmm.dll")] static extern int waveOutOpen(out IntPtr handle, int id, ref WaveFormat format, IntPtr callback, IntPtr instance, int flags);
    [DllImport("winmm.dll")] static extern int waveOutPrepareHeader(IntPtr handle, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern int waveOutUnprepareHeader(IntPtr handle, IntPtr header, int size);
    [DllImport("winmm.dll")] static extern int waveOutWrite(IntPtr handle, IntPtr header, int size);

    static void Main(string[] args)
    {
        if (args.Length < 1) return;
        using var mutex = new Mutex(true, "KoHanCam", out bool first);
        if (!first) return;
        // телефон в своей сети, системный прокси и VPN-прокси не нужны
        WebRequest.DefaultWebProxy = null;
        // камера появляется сразу, с чёрным кадром: иначе программы не могут её открыть до первого кадра с телефона
        camera = scCreateCamera(canvas.Width, canvas.Height, 30);
        lock (gate) Send();
        new Thread(() => Forever(() => Sound(args[0] + "/audio"))) { IsBackground = true }.Start();
        new Thread(() => Forever(() => Video(args[0]))) { IsBackground = true }.Start();
        while (Process.GetProcessesByName("kohanplay").Length > 0)
        {
            Thread.Sleep(500);
            // пока кадров нет, повторяем последний
            lock (gate) if ((DateTime.UtcNow - sent).TotalSeconds > 1) Send();
        }
    }

    static void Forever(Action work)
    {
        while (true) { try { work(); } catch (Exception) { } Thread.Sleep(2000); }
    }

    static Stream Open(string url) => ((HttpWebResponse)WebRequest.Create(url).GetResponse()).GetResponseStream();

    static string Line(Stream s)
    {
        var text = new StringBuilder();
        for (int c = s.ReadByte(); c != '\n'; c = s.ReadByte()) { if (c < 0) throw new IOException(); if (c != '\r') text.Append((char)c); }
        return text.ToString();
    }

    static bool Fill(Stream s, byte[] buffer)
    {
        for (int done = 0; done < buffer.Length;) { int n = s.Read(buffer, done, buffer.Length - done); if (n <= 0) return false; done += n; }
        return true;
    }

    static IntPtr camera;
    static readonly Bitmap canvas = new Bitmap(1920, 1080, PixelFormat.Format24bppRgb);
    static readonly object gate = new object();
    static DateTime sent;

    static void Send()
    {
        var data = canvas.LockBits(new Rectangle(0, 0, canvas.Width, canvas.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        scSendFrame(camera, data.Scan0);
        canvas.UnlockBits(data);
        sent = DateTime.UtcNow;
    }

    static void Video(string url)
    {
        using var s = Open(url);
        while (true)
        {
            int length = 0;
            for (var line = Line(s); line.Length > 0 || length == 0; line = Line(s))
                if (line.StartsWith("Content-Length:")) length = int.Parse(line.Substring(15));
            var jpeg = new byte[length];
            if (!Fill(s, jpeg)) return;
            using var image = new Bitmap(new MemoryStream(jpeg));
            lock (gate)
            {
                // кадр вписывается целиком, без растягивания
                float scale = Math.Min((float)canvas.Width / image.Width, (float)canvas.Height / image.Height);
                int w = (int)(image.Width * scale), h = (int)(image.Height * scale);
                using (var g = Graphics.FromImage(canvas))
                {
                    g.Clear(Color.Black);
                    g.DrawImage(image, (canvas.Width - w) / 2, (canvas.Height - h) / 2, w, h);
                }
                Send();
            }
        }
    }

    static void Sound(string url)
    {
        int device = -1;
        for (int i = 0; i < waveOutGetNumDevs(); i++)
            if (waveOutGetDevCapsW((IntPtr)i, out var caps, Marshal.SizeOf<Caps>()) == 0 && caps.name.StartsWith("CABLE Input")) device = i;
        if (device < 0) return;
        var format = new WaveFormat { tag = 1, channels = 1, rate = 48000, bytes = 96000, align = 2, bits = 16 };
        if (waveOutOpen(out var output, device, ref format, IntPtr.Zero, IntPtr.Zero, 0) != 0) return;
        using var s = Open(url);
        const int size = 1920, count = 12; // по 20 мс
        var headers = new IntPtr[count];
        for (int i = 0; i < count; i++)
        {
            headers[i] = Marshal.AllocHGlobal(Marshal.SizeOf<Header>());
            Marshal.StructureToPtr(new Header { data = Marshal.AllocHGlobal(size), length = size }, headers[i], false);
        }
        var chunk = new byte[size];
        for (int i = 0; Fill(s, chunk); i = (i + 1) % count)
        {
            var h = Marshal.PtrToStructure<Header>(headers[i]);
            if ((h.flags & 2) != 0)
            {
                while ((Marshal.PtrToStructure<Header>(headers[i]).flags & 1) == 0) Thread.Sleep(2);
                waveOutUnprepareHeader(output, headers[i], Marshal.SizeOf<Header>());
                h = Marshal.PtrToStructure<Header>(headers[i]);
                h.flags = 0;
                Marshal.StructureToPtr(h, headers[i], false);
            }
            Marshal.Copy(chunk, 0, h.data, size);
            waveOutPrepareHeader(output, headers[i], Marshal.SizeOf<Header>());
            waveOutWrite(output, headers[i], Marshal.SizeOf<Header>());
        }
    }
}
