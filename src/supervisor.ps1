# Join the job *before* starting the CLI. All children inherit membership at
# creation, but not the job handle. Killing this wrapper or returning from it
# closes the last handle, including when the CLI already left helpers behind.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class Containment {
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits {
        public long ProcessTime, JobTime;
        public uint LimitFlags;
        public UIntPtr WorkingSetMin, WorkingSetMax;
        public uint ProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();

    public static void Join() {
        // Keep this non-inheritable handle open for the wrapper's lifetime.
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        var limits = new ExtendedLimits { LimitFlags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits))
            || !AssignProcessToJobObject(job, GetCurrentProcess())) throw new InvalidOperationException();
    }
}
'@
    [Containment]::Join()
    $owner = [Diagnostics.Process]::GetProcessById([int]$env:NEMESIS_OWNER)
    $start = [Diagnostics.ProcessStartInfo]::new($env:NEMESIS_FILE, $env:NEMESIS_ARGS)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    foreach ($key in 'NEMESIS_OWNER', 'NEMESIS_FILE', 'NEMESIS_ARGS', 'PSModulePath', 'PSExecutionPolicyPreference') {
        $start.EnvironmentVariables.Remove($key)
    }
    if ($owner.HasExited) { exit 254 }
    # Redirect stdin as bytes; this also makes ProcessStartInfo explicitly pass
    # the two inherited output handles (STARTF_USESTDHANDLES) without decoding.
    $cli = [Diagnostics.Process]::Start($start)
    # A CLI may exit without consuming a large prompt. Never block cleanup on
    # a helper still holding its read end of the input pipe.
    $stdin = $cli.StandardInput.BaseStream
    $copy = [Console]::OpenStandardInput().CopyToAsync($stdin)
    while (!$cli.WaitForExit(100)) {
        if ($owner.HasExited) { exit 254 }
        if ($copy -and $copy.IsCompleted) {
            $stdin.Close()
            $copy = $null
        }
    }
    exit $cli.ExitCode
} catch {
    # Never launch outside containment or echo the command on setup failure.
    exit 254
}
