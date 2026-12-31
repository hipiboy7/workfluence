import { EntitiesReader } from './domain/entities';
import { Inventory, keepText, type InventoryResult } from './domain/inventory';
import { DEFAULT_MAX_XML_BYTES, ExportZip } from './export-zip';

/** ZIP 하나를 두 번 읽어 센다 (P26_설계서_Import J절). DB도 네트워크도 쓰지 않고, 디스크에 쓰지 않는다 */
export async function inspectExport(path: string, opts: { maxXmlBytes?: number; onPass?: (n: 1 | 2) => void } = {}): Promise<InventoryResult> {
  const zip = await ExportZip.open(path);
  try {
    const inv = new Inventory();
    for (const e of zip.entries) inv.addFile(e.name, e.bytes);
    inv.addDescriptor(await zip.descriptor());
    for (const pass of [1, 2] as const) {
      opts.onPass?.(pass);
      const reader = new EntitiesReader({
        onObject: (o) => (pass === 1 ? inv.addObject(o) : inv.addBody(o)),
        keepText: (cls, field) => keepText(pass, cls, field),
      });
      await zip.read('entities.xml', (s) => reader.write(s), opts.maxXmlBytes ?? DEFAULT_MAX_XML_BYTES);
      reader.end();
      if (pass === 1) inv.index(reader.softErrors);
    }
    return inv.result();
  } finally {
    zip.close();
  }
}
