import { X } from "lucide-react"
import { useServicePanelStore } from "../stores/servicePanelStore"
import { ServicePage } from "./ServicePage"
import { cn } from "../lib/utils"

export function ServicePanel() {
  const open = useServicePanelStore((s) => s.open)
  const close = useServicePanelStore((s) => s.close)

  return (
    <div
      className={cn(
        "fixed inset-y-0 right-0 z-[200] flex w-[520px] max-w-[95vw] flex-col bg-background border-l border-border shadow-xl",
        "transition-transform duration-300 ease-glide motion-reduce:transition-none",
        open ? "translate-x-0" : "translate-x-full"
      )}
      inert={!open}
    >
      <button
        type="button"
        onClick={close}
        className="absolute top-3 right-3 z-10 flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        title="Close services panel"
      >
        <X className="h-4 w-4" />
      </button>
      {open && <ServicePage />}
    </div>
  )
}
