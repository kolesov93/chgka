import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';


export const STATIC_ASSET_DIRECTORIES = ['images', 'sounds'];


function listFiles(directory) {
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) visit(path);
      if (entry.isFile()) files.push(path);
    }
  };
  visit(directory);
  return files.sort();
}


export function staticAssetVersion(publicDirectory) {
  const hash = createHash('sha256');
  for (const assetDirectory of STATIC_ASSET_DIRECTORIES) {
    const root = join(publicDirectory, assetDirectory);
    for (const path of listFiles(root)) {
      const assetPath = relative(publicDirectory, path).split(sep).join('/');
      hash.update(assetPath);
      hash.update('\0');
      hash.update(readFileSync(path));
      hash.update('\0');
    }
  }
  return hash.digest('hex').slice(0, 16);
}
