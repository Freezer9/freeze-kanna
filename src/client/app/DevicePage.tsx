import { useCallback, useEffect, useRef, useState } from "react"
import { Smartphone, Monitor, RefreshCw, Terminal, Wifi, WifiOff, ExternalLink } from "lucide-react"
import { Button } from "../components/ui/button"
import { useDragResize } from "../hooks/useDragResize"
import {
  DEVICE_MIRROR_DEFAULT_HEIGHT_PX,
  DEVICE_MIRROR_MAX_HEIGHT_PX,
  DEVICE_MIRROR_MIN_HEIGHT_PX,
  useDevicePanelStore,
} from "../stores/devicePanelStore"
import { cn } from "../lib/utils"

interface AdbDevice {
  id: string
  state: "device" | "offline" | "unauthorized" | "unknown"
  model?: string
}

interface DeviceListResponse {
  devices: AdbDevice[]
  error?: string
}

interface CommandResponse {
  output: string
  error?: string
}

function DeviceStateIcon({ state }: { state: AdbDevice["state"] }) {
  if (state === "device") return <Wifi className="h-3.5 w-3.5 text-emerald-500" />
  return <WifiOff className="h-3.5 w-3.5 text-amber-500" />
}

const QUICK_COMMANDS = [
  { label: "List packages", cmd: "shell pm list packages -3" },
  { label: "Screenshot", cmd: "shell screencap -p /sdcard/screen.png && pull /sdcard/screen.png ." },
  { label: "Logcat (last 50)", cmd: "logcat -d -t 50" },
  { label: "Battery info", cmd: "shell dumpsys battery" },
  { label: "IP address", cmd: "shell ip addr show wlan0" },
  { label: "Enable WiFi debug", cmd: "tcpip 5555" },
]

export function DevicePage() {
  const [devices, setDevices] = useState<AdbDevice[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedDevice, setSelectedDevice] = useState<string | null>(null)
  const [cmdOutput, setCmdOutput] = useState<string>("")
  const [cmdRunning, setCmdRunning] = useState(false)
  const [customCmd, setCustomCmd] = useState("")
  const [scrcpyUrl, setScrcpyUrl] = useState("http://localhost:8000")
  const [showScrcpy, setShowScrcpy] = useState(false)
  const outputRef = useRef<HTMLPreElement>(null)
  const mirrorMode = useDevicePanelStore((s) => s.mirrorMode)
  const setMirrorMode = useDevicePanelStore((s) => s.setMirrorMode)
  const mirrorHeightPx = useDevicePanelStore((s) => s.mirrorHeightPx)
  const setMirrorHeightPx = useDevicePanelStore((s) => s.setMirrorHeightPx)
  const mirrorResize = useDragResize({
    axis: "y",
    value: mirrorHeightPx,
    min: DEVICE_MIRROR_MIN_HEIGHT_PX,
    max: DEVICE_MIRROR_MAX_HEIGHT_PX,
    onCommit: setMirrorHeightPx,
    onReset: () => setMirrorHeightPx(DEVICE_MIRROR_DEFAULT_HEIGHT_PX),
  })

  const fetchDevices = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/device/list")
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json() as DeviceListResponse
      setDevices(data.devices)
      if (data.error) setError(data.error)
      // Auto-select first connected device
      const connected = data.devices.find((d) => d.state === "device")
      if (connected && !selectedDevice) setSelectedDevice(connected.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch devices")
      setDevices([])
    } finally {
      setLoading(false)
    }
  }, [selectedDevice])

  useEffect(() => {
    void fetchDevices()
    const interval = setInterval(() => void fetchDevices(), 5000)
    return () => clearInterval(interval)
  }, [fetchDevices])

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight
    }
  }, [cmdOutput])

  const runCommand = useCallback(async (cmd: string) => {
    if (!selectedDevice || !cmd.trim()) return
    setCmdRunning(true)
    setCmdOutput((prev) => `${prev}$ adb -s ${selectedDevice} ${cmd}\n`)
    try {
      const res = await fetch("/api/device/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: selectedDevice, command: cmd }),
      })
      const data = await res.json() as CommandResponse
      setCmdOutput((prev) => `${prev}${data.output || data.error || "(no output)"}\n\n`)
    } catch (err) {
      setCmdOutput((prev) => `${prev}Error: ${err instanceof Error ? err.message : "Unknown error"}\n\n`)
    } finally {
      setCmdRunning(false)
    }
  }, [selectedDevice])

  const handleCustomCmd = useCallback(async (e: React.FormEvent) => {
    e.preventDefault()
    if (!customCmd.trim()) return
    await runCommand(customCmd)
    setCustomCmd("")
  }, [customCmd, runCommand])

  const connectedDevices = devices.filter((d) => d.state === "device")

  return (
    <div className="@container flex flex-col h-dvh min-h-0 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-start px-4 py-3 border-b border-border shrink-0">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">Device Manager</span>
          {connectedDevices.length > 0 && (
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500/15 px-1 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              {connectedDevices.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => void fetchDevices()}
            disabled={loading}
            title="Refresh devices"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="flex flex-1 min-h-0 flex-col overflow-hidden @[680px]:flex-row">
        {/* Left panel: devices + controls. Stacked above the output while the
            panel is narrow (a phone, or dragged small), beside it once wide. */}
        <div className="flex max-h-[40%] w-full shrink-0 flex-col overflow-y-auto border-b border-border @[680px]:max-h-none @[680px]:w-72 @[680px]:border-b-0 @[680px]:border-r">
          {/* Device list */}
          <div className="p-3 border-b border-border">
            <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">ADB Devices</p>
            {error && (
              <p className="text-xs text-destructive mb-2">{error}</p>
            )}
            {!loading && devices.length === 0 && (
              <div className="text-center py-4">
                <WifiOff className="h-6 w-6 text-muted-foreground mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No devices connected</p>
                <p className="text-xs text-muted-foreground mt-1">Run: <code className="font-mono">adb connect phone_ip:5555</code></p>
              </div>
            )}
            <div className="space-y-1">
              {devices.map((device) => (
                <button
                  key={device.id}
                  type="button"
                  onClick={() => setSelectedDevice(device.id)}
                  className={cn(
                    "w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors",
                    selectedDevice === device.id
                      ? "bg-muted border border-border"
                      : "hover:bg-muted/50 border border-transparent"
                  )}
                >
                  <DeviceStateIcon state={device.state} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs">{device.id}</p>
                    <p className="text-[10px] text-muted-foreground capitalize">{device.state}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Quick commands */}
          <div className="p-3 border-b border-border">
            <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">Quick Commands</p>
            <div className="space-y-1">
              {QUICK_COMMANDS.map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  disabled={!selectedDevice || cmdRunning}
                  onClick={() => void runCommand(item.cmd)}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Terminal className="h-3 w-3 shrink-0" />
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* scrcpy */}
          <div className="p-3">
            <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">Screen Mirror</p>
            <div className="space-y-2">
              <input
                type="text"
                value={scrcpyUrl}
                onChange={(e) => setScrcpyUrl(e.target.value)}
                placeholder="scrcpy-web URL"
                className="w-full rounded-lg border border-border bg-background px-2 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <div className="flex gap-1" role="group" aria-label="Mirror view">
                {([
                  { mode: "mobile", label: "Mobile", Icon: Smartphone },
                  { mode: "desktop", label: "Desktop", Icon: Monitor },
                ] as const).map(({ mode, label, Icon }) => (
                  <Button
                    key={mode}
                    variant={mirrorMode === mode ? "secondary" : "ghost"}
                    size="sm"
                    aria-pressed={mirrorMode === mode}
                    className={cn("flex-1 h-7 gap-1 text-xs", mirrorMode === mode && "bg-muted text-foreground")}
                    onClick={() => setMirrorMode(mode)}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </Button>
                ))}
              </div>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => setShowScrcpy((v) => !v)}
                >
                  {showScrcpy ? "Hide" : "Show"} Mirror
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => window.open(scrcpyUrl, "_blank")}
                  title="Open in new tab"
                >
                  <ExternalLink className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Right panel: output + scrcpy */}
        <div className="flex flex-col flex-1 min-w-0 min-h-[200px] @[680px]:min-h-0">
          {/* scrcpy iframe */}
          {showScrcpy && (
            <>
              <div
                className="relative flex max-h-[70%] shrink-0 items-center justify-center bg-black"
                style={{ height: mirrorResize.size }}
              >
                <iframe
                  src={scrcpyUrl}
                  className={cn(
                    "h-full max-w-full",
                    mirrorMode === "mobile" ? "aspect-[9/19.5]" : "w-full",
                    // The iframe swallows pointer events, which would drop the drag
                    // the moment the cursor crossed it.
                    mirrorResize.dragging && "pointer-events-none"
                  )}
                  title="Device screen"
                />
              </div>
              <div
                {...mirrorResize.separatorProps}
                aria-label="Resize device mirror"
                className={cn(
                  "relative z-10 -my-1 h-2 shrink-0 cursor-row-resize touch-none focus-visible:outline-none",
                  "after:absolute after:inset-x-0 after:top-1/2 after:h-px after:-translate-y-1/2 after:bg-border after:transition-colors",
                  mirrorResize.dragging
                    ? "after:bg-primary"
                    : "hover:after:bg-primary/60 focus-visible:after:bg-primary/60"
                )}
              />
            </>
          )}

          {/* Command output */}
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex items-center justify-between px-3 py-1.5 border-b border-border shrink-0">
              <span className="text-xs text-muted-foreground font-mono">output</span>
              <button
                type="button"
                onClick={() => setCmdOutput("")}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                clear
              </button>
            </div>
            <pre
              ref={outputRef}
              className="flex-1 min-h-0 overflow-y-auto p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-all bg-background"
            >
              {cmdOutput || <span className="text-muted-foreground">Select a device and run a command…</span>}
              {cmdRunning && <span className="animate-pulse text-muted-foreground">▊</span>}
            </pre>

            {/* Custom command input */}
            <form
              onSubmit={(e) => void handleCustomCmd(e)}
              className="flex items-center gap-2 border-t border-border px-3 py-2 shrink-0"
            >
              <span className="text-xs text-muted-foreground font-mono shrink-0">
                adb {selectedDevice ? `-s ${selectedDevice}` : ""}
              </span>
              <input
                type="text"
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
                placeholder="shell ls /sdcard"
                disabled={!selectedDevice || cmdRunning}
                className="flex-1 min-w-0 bg-transparent font-mono text-xs focus:outline-none placeholder:text-muted-foreground/50 disabled:opacity-40"
              />
              <Button
                type="submit"
                variant="ghost"
                size="sm"
                disabled={!selectedDevice || cmdRunning || !customCmd.trim()}
                className="h-6 px-2 text-xs shrink-0"
              >
                Run
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  )
}
