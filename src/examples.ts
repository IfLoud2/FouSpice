import type { Doc } from "./model";

const files = import.meta.glob("../examples/*.fsp.json", { eager: true, import: "default" }) as Record<string, Doc>;

export const EXAMPLES = Object.entries(files)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, doc]) => ({ file: path.split("/").pop()!, title: doc.meta?.title ?? path, description: doc.meta?.description ?? "", doc }));
