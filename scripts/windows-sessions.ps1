# Prints Windows sessions of this computer as one JSON line: on every change and every 30 seconds.
# Started by the Orbita server (src/desktop.mjs); exits together with it.
param([int]$ParentId = 0)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class OrbitaSessions
{
    [StructLayout(LayoutKind.Sequential)]
    struct Info { public int Id; public IntPtr Station; public int State; }

    [DllImport("wtsapi32.dll", EntryPoint = "WTSEnumerateSessionsW", SetLastError = true)]
    static extern bool Enumerate(IntPtr server, int reserved, int version, out IntPtr list, out int count);
    [DllImport("wtsapi32.dll", EntryPoint = "WTSQuerySessionInformationW", SetLastError = true)]
    static extern bool Query(IntPtr server, int id, int infoClass, out IntPtr buffer, out int bytes);
    [DllImport("wtsapi32.dll", EntryPoint = "WTSFreeMemory")]
    static extern void Free(IntPtr memory);

    const int ClientName = 10, SessionInfo = 24, ConnectTimeOffset = 176;

    static string Client(int id)
    {
        IntPtr p; int n;
        if (!Query(IntPtr.Zero, id, ClientName, out p, out n)) return "";
        try { return Marshal.PtrToStringUni(p) ?? ""; } finally { Free(p); }
    }
    static long Connected(int id)
    {
        IntPtr p; int n;
        if (!Query(IntPtr.Zero, id, SessionInfo, out p, out n)) return 0;
        try { return n >= ConnectTimeOffset + 8 ? Marshal.ReadInt64(p, ConnectTimeOffset) : 0; } finally { Free(p); }
    }
    static string Json(string s)
    {
        StringBuilder b = new StringBuilder("\"");
        foreach (char c in s) { if (c < 32 || c > 126 || c == '"' || c == '\\') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); }
        return b.Append('"').ToString();
    }
    public static string Snapshot()
    {
        IntPtr list; int count;
        if (!Enumerate(IntPtr.Zero, 0, 1, out list, out count)) throw new Exception("WTSEnumerateSessions: error " + Marshal.GetLastWin32Error());
        try
        {
            StringBuilder b = new StringBuilder("[");
            int size = Marshal.SizeOf(typeof(Info));
            for (int i = 0; i < count; i++)
            {
                Info s = (Info)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + (long)i * size), typeof(Info));
                if (i > 0) b.Append(',');
                b.Append("{\"id\":").Append(s.Id).Append(",\"state\":").Append(s.State)
                 .Append(",\"station\":").Append(Json(Marshal.PtrToStringUni(s.Station) ?? ""))
                 .Append(",\"client\":").Append(Json(Client(s.Id)))
                 .Append(",\"connected\":\"").Append(Connected(s.Id)).Append("\"}");
            }
            return b.Append(']').ToString();
        }
        finally { Free(list); }
    }
}
'@
$previous = ''
$ticks = 0
while ($true) {
    if ($ParentId -gt 0 -and -not (Get-Process -Id $ParentId -ErrorAction SilentlyContinue)) { exit 0 }
    $line = [OrbitaSessions]::Snapshot()
    if ($line -ne $previous -or $ticks -ge 15) {
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
        $previous = $line
        $ticks = 0
    }
    $ticks++
    Start-Sleep -Seconds 2
}
