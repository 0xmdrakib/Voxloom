using System;
using System.IO;

internal static class AppPaths
{
    public const string Version = "0.3.0";

    public static string DataDirectory
    {
        get
        {
            string overridePath = Environment.GetEnvironmentVariable("VOXLOOM_DATA_DIR");
            if (!String.IsNullOrWhiteSpace(overridePath)) return Path.GetFullPath(overridePath);
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Voxloom");
        }
    }
}
