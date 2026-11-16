/**
 * The name an expert goes by on hcom. hcom takes lowercase letters, digits
 * and underscores only (hyphens are its tag separator), so an expert's name
 * is flattened to that. The Head of Product is always `head`; an expert whose
 * name flattens to it is refused.
 */
export const HEAD_HCOM_NAME = "head"

export function expertHcomName(name: string) {
  const flat = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30)
    .replace(/_+$/g, "")
  return flat || "expert"
}

export const HCOM_NAME_PATTERN = /^[a-z0-9_]+$/
