import { create } from "zustand"

interface DevicePanelStore {
  open: boolean
  toggle: () => void
  close: () => void
}

export const useDevicePanelStore = create<DevicePanelStore>((set) => ({
  open: false,
  toggle: () => set((s) => ({ open: !s.open })),
  close: () => set({ open: false }),
}))
