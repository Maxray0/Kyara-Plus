import { storage } from 'wxt/utils/storage';

/**
 * Sauvegarde et restauration de la configuration : copie automatique dans le stockage
 * synchronisé du navigateur (restaurée après une mise à jour) et fichiers JSON lisibles.
 * Aucun secret, aucune donnée de session ; la restauration ne peut écrire que les clés
 * connues, jamais une clé arbitraire lue dans le fichier.
 */

export const BACKUP_VERSION = 1;

/** Réglages de configuration, recopiés automatiquement dans `storage.sync`. */
export const CONFIG_KEYS = [
  'settings',
  'sellSettings',
  'tradeSettings',
  'automationBudget',
  'buyAutoSettings',
  'autoReprice',
  'marketWatch',
  'marketWatches',
  'watchedCards',
  'marketSearch',
  'offersGoodOnly',
  'offersAuto',
] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];

/** Clés locales sauvegardées dans le fichier JSON (configuration et données de travail). */
export const BACKUP_KEYS = [
  ...CONFIG_KEYS,
  'buyPlan',
  'buyOrders',
  'orderQueue',
  'wishlist',
  'sellPrices',
] as const;

export type BackupKey = (typeof BACKUP_KEYS)[number];

export interface Backup {
  version: number;
  at: number;
  data: Partial<Record<BackupKey, unknown>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Ne garde que les clés connues et définies. */
export function buildBackup(raw: Record<string, unknown>, now = Date.now()): Backup {
  const data: Partial<Record<BackupKey, unknown>> = {};
  for (const key of BACKUP_KEYS) {
    if (raw[key] !== undefined) data[key] = raw[key];
  }
  return { version: BACKUP_VERSION, at: now, data };
}

export type ParseResult = { ok: true; backup: Backup } | { ok: false; error: string };

export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Fichier JSON illisible.' };
  }
  if (!isRecord(raw)) return { ok: false, error: 'Format de sauvegarde inattendu.' };
  const version = Number(raw.version);
  if (!Number.isSafeInteger(version) || version < 1 || version > BACKUP_VERSION) {
    return { ok: false, error: 'Version de sauvegarde non reconnue.' };
  }
  if (!isRecord(raw.data)) return { ok: false, error: 'Sauvegarde vide ou sans données.' };
  const at = Number(raw.at);
  const data: Partial<Record<BackupKey, unknown>> = {};
  for (const key of BACKUP_KEYS) {
    if (raw.data[key] !== undefined) data[key] = raw.data[key];
  }
  if (!Object.keys(data).length) return { ok: false, error: 'Aucune clé connue dans la sauvegarde.' };
  return {
    ok: true,
    backup: { version: BACKUP_VERSION, at: Number.isFinite(at) && at > 0 ? at : 0, data },
  };
}

export function backupSummary(backup: Backup): string {
  const keys = Object.keys(backup.data) as BackupKey[];
  const when = backup.at ? new Date(backup.at).toLocaleString('fr-FR') : 'date inconnue';
  return `${keys.length} réglage(s) sauvegardé(s) · ${when}`;
}

export function backupJson(backup: Backup): string {
  return JSON.stringify(backup, null, 2);
}

/**
 * Caches de travail effaçables sans toucher aux réglages, aux journaux ni aux ventes.
 * Le catalogue et les prix se relisent tout seuls ; la duplication et les opportunités
 * se recalculent. `kyara-plus:prices:v1` vit hors du préfixe `local:` (cache Better Kyara).
 */
export const CACHE_KEYS = [
  'catalog',
  'sellPrices',
  'wish-owned',
  'wishlist',
  'duplicateScan',
  'opportunities',
  'duplicateScanAt',
] as const;

/** Clés hors préfixe local, effacées avec les mêmes précautions. */
export const RAW_CACHE_KEYS = ['kyara-plus:prices:v1'] as const;

/** Efface les caches de travail ; renvoie le nombre de clés réellement retirées. */
export async function clearCaches(): Promise<number> {
  let removed = 0;
  for (const key of CACHE_KEYS) {
    const path = `local:${key}` as const;
    const present = await storage.getItem(path).catch(() => null);
    if (present === null || present === undefined) continue;
    await storage.removeItem(path).catch(() => undefined);
    removed += 1;
  }
  for (const key of RAW_CACHE_KEYS) {
    const present = await storage.getItem(key as never).catch(() => null);
    if (present === null || present === undefined) continue;
    await storage.removeItem(key as never).catch(() => undefined);
    removed += 1;
  }
  return removed;
}

async function readLocal(keys: readonly string[]): Promise<Record<string, unknown>> {
  const entries = await storage.getItems(keys.map((key) => `local:${key}` as const));
  const values: Record<string, unknown> = {};
  for (const entry of entries) {
    if (entry.value === null || entry.value === undefined) continue;
    values[entry.key.replace(/^local:/, '')] = entry.value;
  }
  return values;
}

async function readConfigValues(): Promise<Partial<Record<ConfigKey, unknown>>> {
  const raw = await readLocal(CONFIG_KEYS);
  const data: Partial<Record<ConfigKey, unknown>> = {};
  for (const key of CONFIG_KEYS) {
    if (raw[key] !== undefined) data[key] = raw[key];
  }
  return data;
}

/** Lit les clés connues du stockage local. */
export async function exportBackup(now = Date.now()): Promise<Backup> {
  return buildBackup(await readLocal(BACKUP_KEYS), now);
}

/** Exporte uniquement la configuration (sans caches de travail ni historique). */
export async function exportConfig(now = Date.now()): Promise<Backup> {
  const data = (await readConfigValues()) as Partial<Record<BackupKey, unknown>>;
  return { version: BACKUP_VERSION, at: now, data };
}

/** Écrit uniquement les clés connues ; renvoie celles réellement restaurées. */
export async function restoreBackup(backup: Backup): Promise<BackupKey[]> {
  const written: BackupKey[] = [];
  for (const key of BACKUP_KEYS) {
    if (backup.data[key] === undefined) continue;
    await storage.setItem(`local:${key}` as const, backup.data[key]);
    written.push(key);
  }
  return written;
}

/* --- Sauvegarde automatique dans le stockage synchronisé ------------------ */

export const AUTO_BACKUP_VERSION = 1;
export const AUTO_BACKUP_META_KEY = 'sync:kyaraConfigBackup';
const AUTO_BACKUP_PREFIX = 'sync:kyaraConfigBackup:';
/** Marge sous la limite de 8 Ko par élément du stockage synchronisé. */
const SYNC_ITEM_MAX = 7_000;

export interface AutoBackupMeta {
  version: number;
  at: number;
  keys: ConfigKey[];
}

interface AutoBackupEntry {
  value: unknown;
}

const autoKey = (key: ConfigKey): `sync:${string}` => `${AUTO_BACKUP_PREFIX}${key}`;

function isConfigKey(key: string): key is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(key);
}

function jsonSize(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Relit l'en-tête de la sauvegarde automatique ; null si absent ou illisible. */
export async function readAutoBackupMeta(): Promise<AutoBackupMeta | null> {
  const raw = await storage
    .getItem<unknown>(AUTO_BACKUP_META_KEY as `sync:${string}`)
    .catch(() => null);
  if (!isRecord(raw)) return null;
  if (raw.version !== AUTO_BACKUP_VERSION || !Array.isArray(raw.keys)) return null;
  const keys = raw.keys.filter(
    (key): key is ConfigKey => typeof key === 'string' && isConfigKey(key),
  );
  const at = Number(raw.at);
  return { version: AUTO_BACKUP_VERSION, at: Number.isFinite(at) && at > 0 ? at : 0, keys };
}

async function writeAutoBackupNow(now: number): Promise<AutoBackupMeta> {
  const data = await readConfigValues();
  const previous = await readAutoBackupMeta();
  const keys: ConfigKey[] = [];
  for (const key of CONFIG_KEYS) {
    if (!(key in data)) continue;
    const value = data[key];
    if (jsonSize(value) > SYNC_ITEM_MAX) continue;
    try {
      await storage.setItem<AutoBackupEntry>(autoKey(key), { value });
      keys.push(key);
    } catch {
      // Quota ou stockage synchronisé indisponible : les autres clés restent sauvées.
    }
  }
  for (const key of previous?.keys ?? []) {
    if (!keys.includes(key)) await storage.removeItem(autoKey(key)).catch(() => undefined);
  }
  const meta: AutoBackupMeta = { version: AUTO_BACKUP_VERSION, at: now, keys };
  await storage.setItem(AUTO_BACKUP_META_KEY as `sync:${string}`, meta).catch(() => undefined);
  return meta;
}

/**
 * Restaure les clés de configuration absentes du stockage local depuis la sauvegarde
 * synchronisée, sans jamais écraser une valeur locale présente. C'est ce qui remet les
 * réglages en place après une mise à jour qui aurait vidé le stockage local.
 */
export async function restoreConfigFromBackup(): Promise<ConfigKey[]> {
  const meta = await readAutoBackupMeta();
  if (!meta) return [];
  const restored: ConfigKey[] = [];
  for (const key of meta.keys) {
    const local = await storage.getItem(`local:${key}` as `local:${string}`).catch(() => null);
    if (local !== null && local !== undefined) continue;
    const entry = await storage.getItem<AutoBackupEntry>(autoKey(key)).catch(() => null);
    if (!isRecord(entry) || !('value' in entry)) continue;
    const value = (entry as AutoBackupEntry).value;
    if (value === undefined || value === null) continue;
    try {
      await storage.setItem(`local:${key}` as `local:${string}`, value);
      restored.push(key);
    } catch {
      // Stockage local indisponible : on continue avec les autres clés.
    }
  }
  return restored;
}

let autoBackupQueue: Promise<unknown> = Promise.resolve();

function queueBackup<T>(task: () => Promise<T>): Promise<T> {
  const run = autoBackupQueue.catch(() => undefined).then(task);
  autoBackupQueue = run.catch(() => undefined);
  return run;
}

/** Enregistre tout de suite la configuration locale dans le stockage synchronisé. */
export function saveAutoBackup(now = Date.now()): Promise<AutoBackupMeta> {
  return queueBackup(() => writeAutoBackupNow(now));
}

export interface AutoBackupSync {
  restored: ConfigKey[];
  meta: AutoBackupMeta;
}

/** Restaure les clés absentes puis enregistre l'état courant de la configuration. */
export function syncConfigBackup(now = Date.now()): Promise<AutoBackupSync> {
  return queueBackup(async () => {
    const restored = await restoreConfigFromBackup();
    const meta = await writeAutoBackupNow(now);
    return { restored, meta };
  });
}

/** Ne recopie que les clés modifiées : une seule écriture synchronisée par réglage changé. */
function mirrorConfigChanges(changes: Record<string, unknown>): Promise<void> {
  return queueBackup(async () => {
    const meta = await readAutoBackupMeta();
    if (!meta) {
      await writeAutoBackupNow(Date.now());
      return;
    }
    const keys = new Set<ConfigKey>(meta.keys);
    let keysChanged = false;
    for (const key of CONFIG_KEYS) {
      if (!(key in changes)) continue;
      const change = changes[key] as { newValue?: unknown } | undefined;
      const value = change?.newValue;
      // Une clé locale effacée n'efface jamais la sauvegarde : elle sert justement à la restaurer.
      if (value === undefined || value === null || jsonSize(value) > SYNC_ITEM_MAX) continue;
      try {
        await storage.setItem<AutoBackupEntry>(autoKey(key), { value });
      } catch {
        continue;
      }
      if (!keys.has(key)) {
        keys.add(key);
        keysChanged = true;
      }
    }
    if (!keysChanged) return;
    const next: AutoBackupMeta = {
      version: AUTO_BACKUP_VERSION,
      at: Date.now(),
      keys: CONFIG_KEYS.filter((key) => keys.has(key)),
    };
    await storage.setItem(AUTO_BACKUP_META_KEY as `sync:${string}`, next).catch(() => undefined);
  });
}

/** Recopie automatiquement chaque réglage local modifié vers le stockage synchronisé. */
export function installAutoBackup(): () => void {
  if (typeof browser === 'undefined' || !browser.storage?.onChanged) return () => {};
  const listener = (changes: Record<string, unknown>, area: string): void => {
    if (area !== 'local') return;
    if (!CONFIG_KEYS.some((key) => key in changes)) return;
    void mirrorConfigChanges(changes).catch(() => undefined);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
