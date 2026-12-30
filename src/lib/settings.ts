import { storage } from 'wxt/utils/storage';

/** Identifiant réel du booster Shōnen Mix sur Kyara (`/api/packs`). */
export const DEFAULT_AUTO_OPEN_PACK_ID = 'all';

export interface Settings {
  /** Ouverture automatique de boosters. Désactivée par défaut. */
  autoOpen: boolean;
  /** Réponse automatique à la boîte « Tu es toujours là ? ». Désactivée par défaut. */
  antiAfk: boolean;
  /** Identifiants des boosters à ouvrir automatiquement. Shōnen Mix par défaut. */
  autoOpenPackIds: string[];
  /** Autorise Auto-Open à dépenser du chakra. Interdit par défaut : seuls dons et boosters offerts. */
  autoOpenAllowChakra: boolean;
  /** Mise en vente automatique des doublons selon les réglages de la page Doublons. Désactivée par défaut. */
  autoSell: boolean;
  /** Vide la file d'ordres d'achat de l'extension dès qu'une place se libère. Désactivée par défaut. */
  orderQueueAuto: boolean;
  /** Coupe-circuit : vrai, aucune boucle ne tourne. Se réarme à la main ; déclenché seul après des échecs. */
  killSwitch: boolean;
  /** Attente d'Auto-Open quand aucun booster ne s'ouvre, en secondes (5 à 300). */
  autoOpenIdleSec: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  autoOpen: false,
  antiAfk: false,
  autoOpenPackIds: [DEFAULT_AUTO_OPEN_PACK_ID],
  autoOpenAllowChakra: false,
  autoSell: false,
  orderQueueAuto: false,
  killSwitch: false,
  autoOpenIdleSec: 30,
};

function idleSeconds(value: unknown): number {
  const seconds = typeof value === 'string' ? Number(value) : value;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds))
    return DEFAULT_SETTINGS.autoOpenIdleSec;
  return Math.min(300, Math.max(5, Math.round(seconds)));
}

function packIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_SETTINGS.autoOpenPackIds];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))];
}

export const settingsItem = storage.defineItem<Settings>('local:settings', {
  fallback: { ...DEFAULT_SETTINGS },
  version: 2,
  migrations: {
    // Sélectionne Shōnen Mix par défaut pour les profils qui n'avaient aucun booster coché.
    2: (value) => {
      if (!value || typeof value !== 'object') return value;
      const previous = value as Partial<Settings>;
      const ids = Array.isArray(previous.autoOpenPackIds)
        ? previous.autoOpenPackIds.filter((id) => typeof id === 'string' && id !== '')
        : [];
      return { ...previous, autoOpenPackIds: ids.length ? ids : [DEFAULT_AUTO_OPEN_PACK_ID] };
    },
  },
});

/** Une option n'est active que si la valeur stockée est exactement `true`. */
export function normalizeSettings(raw: unknown): Settings {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    autoOpen: source.autoOpen === true,
    antiAfk: source.antiAfk === true,
    autoOpenPackIds: packIds(source.autoOpenPackIds),
    autoOpenAllowChakra: source.autoOpenAllowChakra === true,
    autoSell: source.autoSell === true,
    orderQueueAuto: source.orderQueueAuto === true,
    killSwitch: source.killSwitch === true,
    autoOpenIdleSec: idleSeconds(source.autoOpenIdleSec),
  };
}

export async function getSettings(): Promise<Settings> {
  return normalizeSettings(await settingsItem.getValue());
}

let settingsQueue: Promise<unknown> = Promise.resolve();

/** Sérialise les écritures pour que deux interrupteurs cliqués coup sur coup ne s'écrasent pas. */
function queueSettings<T>(task: () => Promise<T>): Promise<T> {
  const run = settingsQueue.catch(() => undefined).then(task);
  settingsQueue = run.catch(() => undefined);
  return run;
}

export function setSetting<K extends keyof Settings>(
  key: K,
  value: Settings[K],
): Promise<Settings> {
  return updateSettings({ [key]: value } as Pick<Settings, K>);
}

/** Écrit plusieurs réglages dans une seule sauvegarde. */
export function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  return queueSettings(async () => {
    const next = normalizeSettings({ ...(await getSettings()), ...patch });
    await settingsItem.setValue(next);
    return next;
  });
}
