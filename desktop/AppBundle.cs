using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;

internal static class AppBundle
{
    private static readonly byte[] Marker = Encoding.ASCII.GetBytes("VXPKGv1!");
    private const int TrailerSize = 48;

    public static string Prepare(string executable, IProgress<int> progress)
    {
        using (var file = File.OpenRead(executable))
        using (var reader = new BinaryReader(file))
        {
            if (file.Length < TrailerSize) return null;
            file.Position = file.Length - Marker.Length;
            if (!reader.ReadBytes(Marker.Length).SequenceEqual(Marker)) return null;

            file.Position = file.Length - TrailerSize;
            byte[] digest = reader.ReadBytes(32);
            long size = reader.ReadInt64();
            long start = file.Length - TrailerSize - size;
            if (size <= 0 || start <= 0) throw new InvalidDataException("The Voxloom application file is incomplete.");

            string id = BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant();
            string packages = Path.Combine(AppPaths.DataDirectory, "app");
            string target = Path.Combine(packages, AppPaths.Version + "-" + id.Substring(0, 16));
            string ready = Path.Combine(target, ".ready");
            if (File.Exists(ready) && File.ReadAllText(ready) == id &&
                File.Exists(Path.Combine(target, "runtime", "python", "python.exe")))
                return target;

            Directory.CreateDirectory(packages);
            if (new DriveInfo(Path.GetPathRoot(packages)).AvailableFreeSpace < 3L * 1024 * 1024 * 1024)
                throw new IOException("Free up at least 3 GB for the local voice engine and try again.");

            var payload = new BundleStream(file, start, size);
            using (var sha = SHA256.Create())
                if (!sha.ComputeHash(payload).SequenceEqual(digest))
                    throw new InvalidDataException("The downloaded Voxloom.exe failed its integrity check.");

            payload.Position = 0;
            string staging = target + ".setup";
            if (Directory.Exists(staging)) Directory.Delete(staging, true);
            Directory.CreateDirectory(staging);
            try
            {
                string prefix = Path.GetFullPath(staging) + Path.DirectorySeparatorChar;
                using (var archive = new ZipArchive(payload, ZipArchiveMode.Read, leaveOpen: true))
                {
                    long total = archive.Entries.Sum(entry => entry.Length);
                    long complete = 0;
                    int previous = -1;
                    foreach (var entry in archive.Entries)
                    {
                        string path = Path.GetFullPath(Path.Combine(staging, entry.FullName));
                        if (entry.Name.Length == 0 || !path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("The Voxloom bundle contains an unexpected path.");
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        using (var output = new FileStream(path, FileMode.CreateNew))
                        using (var input = entry.Open()) input.CopyTo(output);
                        complete += entry.Length;
                        int percent = (int)(100 * complete / Math.Max(1, total));
                        if (percent == previous) continue;
                        previous = percent;
                        progress.Report(percent);
                    }
                }
                File.WriteAllText(Path.Combine(staging, ".ready"), id);
                if (Directory.Exists(target)) Directory.Delete(target, true);
                Directory.Move(staging, target);
                return target;
            }
            finally
            {
                if (Directory.Exists(staging)) Directory.Delete(staging, true);
            }
        }
    }

    public static void RegisterWebViewAssemblies(string root)
    {
        AppDomain.CurrentDomain.AssemblyResolve += (_, eventArgs) =>
        {
            string name = new AssemblyName(eventArgs.Name).Name;
            if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
            return Assembly.LoadFrom(Path.Combine(root, name + ".dll"));
        };
    }

    private sealed class BundleStream : Stream
    {
        private readonly Stream file;
        private readonly long start;
        private readonly long size;
        private long position;

        public BundleStream(Stream file, long start, long size)
        {
            this.file = file;
            this.start = start;
            this.size = size;
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return size; } }
        public override long Position
        {
            get { return position; }
            set
            {
                if (value < 0 || value > size) throw new IOException("Invalid offset in the Voxloom bundle.");
                position = value;
            }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            file.Position = start + position;
            int read = file.Read(buffer, offset, (int)Math.Min(count, size - position));
            position += read;
            return read;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long beginning = origin == SeekOrigin.Begin ? 0 : origin == SeekOrigin.Current ? Position : Length;
            Position = checked(beginning + offset);
            return Position;
        }

        public override void Flush() { }
        public override void SetLength(long length) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }
}
