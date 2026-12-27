// Пишет температуру процессора в файл раз в секунду, пока запущен KoHanPlay
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using LibreHardwareMonitor.Hardware;

static class Program
{
    static void Main()
    {
        using var mutex = new Mutex(true, "KoHanSensors", out bool first);
        if (!first) return;
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "KoHanPlay");
        Directory.CreateDirectory(dir);
        var computer = new Computer { IsCpuEnabled = true };
        computer.Open();
        while (Process.GetProcessesByName("kohanplay").Length > 0)
        {
            foreach (var cpu in computer.Hardware.Where(h => h.HardwareType == HardwareType.Cpu))
            {
                cpu.Update();
                var temps = cpu.Sensors.Where(s => s.SensorType == SensorType.Temperature && s.Value > 0).ToList();
                var best = temps.FirstOrDefault(s => s.Name.Contains("Package") || s.Name.Contains("Tctl"))?.Value ?? temps.Max(s => s.Value);
                if (best != null)
                    try { File.WriteAllText(Path.Combine(dir, "cpu.txt"), ((int)best.Value).ToString()); } catch (IOException) { }
            }
            Thread.Sleep(1000);
        }
        computer.Close();
    }
}
