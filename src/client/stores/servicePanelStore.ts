import { create } from "zustand"

interface ServicePanelStore {
  open: boolean
  toggle: () => void
  close: () => void
}

export const useServicePanelStore = create<ServicePanelStore>((set) => ({
  open: false,
  toggle: () => set((s) => ({ open: !s.open })),
  close: () => set({ open: false }),
}))
