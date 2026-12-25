<#
.SYNOPSIS
  Sends a file's bytes unchanged (RAW datatype) to an installed Windows printer.
  Used by the Momobucks Print Bridge for USB thermal printers (ESC/POS).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File raw-print.ps1 -PrinterName:"EPSON TM-T20II" -Path:C:\tmp\job.bin -DocName:"Receipt"

  Before printing, the printer's spooler status is checked (GetPrinter level 2):
  offline, paused, error, paper out, not available or "Use Printer Offline" fail
  with a clear message instead of queueing a job that will never print.
  -CheckOnly runs only that check (nothing is printed; -Path is not needed).

  Exit code 0 on success. On failure: exit code 1 and a one-line message on stderr.
  Success means the job was handed to the Windows spooler.
  Compatible with Windows PowerShell 5.1.
#>
param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [string]$Path,
  [string]$DocName = "Momobucks",
  [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"

function Fail([string]$message) {
  $oneLine = ($message -replace "[\r\n]+", " ").Trim()
  [Console]::Error.WriteLine($oneLine)
  exit 1
}

$source = @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Momobucks {
  public static class RawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOC_INFO_1 {
      [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
      [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
      [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct PRINTER_INFO_2 {
      public string pServerName;
      public string pPrinterName;
      public string pShareName;
      public string pPortName;
      public string pDriverName;
      public string pComment;
      public string pLocation;
      public IntPtr pDevMode;
      public string pSepFile;
      public string pPrintProcessor;
      public string pDatatype;
      public string pParameters;
      public IntPtr pSecurityDescriptor;
      public uint Attributes;
      public uint Priority;
      public uint DefaultPriority;
      public uint StartTime;
      public uint UntilTime;
      public uint Status;
      public uint cJobs;
      public uint AveragePPM;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool OpenPrinter(string pPrinterName, out IntPtr phPrinter, IntPtr pDefault);

    [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "GetPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool GetPrinter(IntPtr hPrinter, int level, IntPtr pPrinter, int cbBuf, out int pcbNeeded);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern int StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOC_INFO_1 di);

    [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
    static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
    static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
    static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
    static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);

    const int ERROR_INVALID_PRINTER_NAME = 1801;

    const uint PRINTER_STATUS_PAUSED = 0x00000001;
    const uint PRINTER_STATUS_ERROR = 0x00000002;
    const uint PRINTER_STATUS_PAPER_JAM = 0x00000008;
    const uint PRINTER_STATUS_PAPER_OUT = 0x00000010;
    const uint PRINTER_STATUS_OFFLINE = 0x00000080;
    const uint PRINTER_STATUS_NOT_AVAILABLE = 0x00001000;
    const uint PRINTER_STATUS_DOOR_OPEN = 0x00400000;
    const uint PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400;

    static Exception Win32(string what) {
      int code = Marshal.GetLastWin32Error();
      return new Exception(what + ": " + new Win32Exception(code).Message + " (Win32 error " + code + ")");
    }

    static IntPtr Open(string printerName) {
      IntPtr h;
      if (!OpenPrinter(printerName, out h, IntPtr.Zero)) {
        int code = Marshal.GetLastWin32Error();
        if (code == ERROR_INVALID_PRINTER_NAME) {
          throw new Exception("Printer \"" + printerName + "\" not found");
        }
        throw new Exception("Could not open printer \"" + printerName + "\": " + new Win32Exception(code).Message + " (Win32 error " + code + ")");
      }
      return h;
    }

    // Throws if the spooler reports the printer cannot print right now.
    // If the status cannot be read, printing is attempted anyway.
    static void CheckStatus(IntPtr h, string printerName) {
      int needed;
      GetPrinter(h, 2, IntPtr.Zero, 0, out needed);
      if (needed <= 0) return;
      IntPtr buf = Marshal.AllocHGlobal(needed);
      try {
        if (!GetPrinter(h, 2, buf, needed, out needed)) return;
        PRINTER_INFO_2 info = (PRINTER_INFO_2)Marshal.PtrToStructure(buf, typeof(PRINTER_INFO_2));
        string p = "Printer \"" + printerName + "\" ";
        if ((info.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0)
          throw new Exception(p + "is offline - check the cable and power; if it is connected, turn off \"Use Printer Offline\" in Windows");
        uint s = info.Status;
        if ((s & PRINTER_STATUS_PAPER_OUT) != 0) throw new Exception(p + "is out of paper");
        if ((s & PRINTER_STATUS_PAPER_JAM) != 0) throw new Exception(p + "has a paper jam");
        if ((s & PRINTER_STATUS_DOOR_OPEN) != 0) throw new Exception(p + "cover is open");
        if ((s & PRINTER_STATUS_OFFLINE) != 0) throw new Exception(p + "is offline - check the cable and power");
        if ((s & PRINTER_STATUS_NOT_AVAILABLE) != 0) throw new Exception(p + "is not available - check the cable and power");
        if ((s & PRINTER_STATUS_PAUSED) != 0) throw new Exception(p + "is paused in Windows - resume it in Printers & scanners");
        if ((s & PRINTER_STATUS_ERROR) != 0) throw new Exception(p + "is in an error state - check the printer");
      } finally {
        Marshal.FreeHGlobal(buf);
      }
    }

    public static void Check(string printerName) {
      IntPtr h = Open(printerName);
      try { CheckStatus(h, printerName); } finally { ClosePrinter(h); }
    }

    public static void Send(string printerName, byte[] bytes, string docName) {
      IntPtr h = Open(printerName);
      try {
        CheckStatus(h, printerName);
        DOC_INFO_1 di = new DOC_INFO_1();
        di.pDocName = docName;
        di.pOutputFile = null;
        di.pDatatype = "RAW";
        if (StartDocPrinter(h, 1, di) == 0) throw Win32("StartDocPrinter failed for \"" + printerName + "\"");
        try {
          if (!StartPagePrinter(h)) throw Win32("StartPagePrinter failed");
          try {
            int written;
            if (!WritePrinter(h, bytes, bytes.Length, out written)) throw Win32("WritePrinter failed");
            if (written != bytes.Length) {
              throw new Exception("WritePrinter wrote " + written + " of " + bytes.Length + " bytes");
            }
          } finally {
            EndPagePrinter(h);
          }
        } finally {
          EndDocPrinter(h);
        }
      } finally {
        ClosePrinter(h);
      }
    }
  }
}
"@

try {
  if (-not ("Momobucks.RawPrinter" -as [type])) {
    try {
      Add-Type -TypeDefinition $source
    } catch {
      Fail ("Could not load the Windows printing helper (Add-Type failed): " + $_.Exception.Message)
    }
  }

  if ($CheckOnly) {
    [Momobucks.RawPrinter]::Check($PrinterName)
    [Console]::Out.WriteLine("Printer `"$PrinterName`" is ready")
    exit 0
  }

  if (-not $Path) { Fail "No print data file given (-Path)" }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { Fail "Print data file not found: $Path" }
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -eq 0) { Fail "Nothing to print (empty data)" }
  [Momobucks.RawPrinter]::Send($PrinterName, $bytes, $DocName)
  exit 0
} catch {
  $ex = $_.Exception
  while ($ex.InnerException) { $ex = $ex.InnerException }
  Fail $ex.Message
}
