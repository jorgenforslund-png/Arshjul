import { getStore } from "@netlify/blobs";

// Data med mejladresser ligger i en egen butik. Äldre driftsättningar av appen saknar
// lösenordsskydd och finns kvar på egna adresser – de känner bara till den gamla butiken.
export const STORE_NAME = "arshjulet-v2";
export const LEGACY_STORE_NAME = "arshjulet-shared";

export const openStore = () => getStore(STORE_NAME);

// setJSON i @netlify/blobs 10.7.9 tappar bort onlyIfNew/onlyIfMatch. set() skickar med dem.
export const writeJSON = (store, key, value, conditions) => store.set(key, JSON.stringify(value), conditions);

const read = (store, key) => store.get(key, { consistency: "strong", type: "json" });

/** Senaste data från den gamla butiken, eller null. Den gamla butiken ändras aldrig. */
export async function readLegacy() {
  const legacy = getStore(LEGACY_STORE_NAME);
  for (const key of ["production/state", "preview/dev/state"]) {
    const value = await read(legacy, key);
    if (value) return value;
  }
  const { blobs } = await legacy.list();
  let newest = null;
  for (const { key } of blobs.filter((blob) => blob.key.endsWith("/state"))) {
    const value = await read(legacy, key);
    if (value && (!newest || (value.revision || 0) > (newest.revision || 0))) newest = value;
  }
  return newest;
}
