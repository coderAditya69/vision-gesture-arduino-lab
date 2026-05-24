const DB_NAME = "vision-gesture-face-store";
const DB_VERSION = 1;
const PEOPLE_STORE = "people";
const MAX_SAMPLES_PER_PERSON = 30;

const normalizeName = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

const requestToPromise = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const transactionDone = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

const makeId = () =>
  crypto.randomUUID?.() ?? `person-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export class FaceStore {
  constructor() {
    this.db = null;
  }

  async open() {
    if (this.db) {
      return this.db;
    }

    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        const people = db.createObjectStore(PEOPLE_STORE, { keyPath: "id" });
        people.createIndex("nameKey", "nameKey", { unique: true });
        people.createIndex("updatedAt", "updatedAt", { unique: false });
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return this.db;
  }

  async allPeople() {
    const db = await this.open();
    const people = await requestToPromise(
      db.transaction(PEOPLE_STORE, "readonly").objectStore(PEOPLE_STORE).getAll(),
    );

    return people.sort((a, b) => a.name.localeCompare(b.name));
  }

  async findByName(name) {
    const db = await this.open();
    const nameKey = normalizeName(name);
    return requestToPromise(
      db.transaction(PEOPLE_STORE, "readonly").objectStore(PEOPLE_STORE).index("nameKey").get(nameKey),
    );
  }

  async savePerson(person) {
    const db = await this.open();
    const tx = db.transaction(PEOPLE_STORE, "readwrite");
    tx.objectStore(PEOPLE_STORE).put(person);
    await transactionDone(tx);
    return person;
  }

  async upsertSample(name, descriptor) {
    const cleanName = name.trim().replace(/\s+/g, " ");
    const nameKey = normalizeName(cleanName);
    const existing = await this.findByName(cleanName);
    const now = new Date().toISOString();

    const person =
      existing ??
      {
        id: makeId(),
        name: cleanName,
        nameKey,
        descriptors: [],
        createdAt: now,
      };

    person.name = cleanName;
    person.nameKey = nameKey;
    person.updatedAt = now;
    person.descriptors = [...(person.descriptors ?? []), Array.from(descriptor)].slice(
      -MAX_SAMPLES_PER_PERSON,
    );

    return this.savePerson(person);
  }

  async deletePerson(id) {
    const db = await this.open();
    const tx = db.transaction(PEOPLE_STORE, "readwrite");
    tx.objectStore(PEOPLE_STORE).delete(id);
    await transactionDone(tx);
  }

  async clear() {
    const db = await this.open();
    const tx = db.transaction(PEOPLE_STORE, "readwrite");
    tx.objectStore(PEOPLE_STORE).clear();
    await transactionDone(tx);
  }

  async exportData() {
    const people = await this.allPeople();
    return {
      schema: "vision-gesture-face-store/v1",
      exportedAt: new Date().toISOString(),
      people,
    };
  }

  async importData(data) {
    if (!data || !Array.isArray(data.people)) {
      throw new Error("Import file does not contain a people array.");
    }

    const existingPeople = await this.allPeople();
    const byName = new Map(existingPeople.map((person) => [person.nameKey, person]));
    const now = new Date().toISOString();
    const db = await this.open();
    const tx = db.transaction(PEOPLE_STORE, "readwrite");
    const store = tx.objectStore(PEOPLE_STORE);

    for (const imported of data.people) {
      if (!imported?.name || !Array.isArray(imported.descriptors)) {
        continue;
      }

      const name = imported.name.trim().replace(/\s+/g, " ");
      const nameKey = normalizeName(name);
      const existing = byName.get(nameKey);
      const descriptors = imported.descriptors
        .filter((descriptor) => Array.isArray(descriptor) && descriptor.length === 128)
        .map((descriptor) => descriptor.map(Number));

      if (!descriptors.length) {
        continue;
      }

      const person = existing ?? {
        id: imported.id || makeId(),
        createdAt: imported.createdAt || now,
        descriptors: [],
      };

      person.name = name;
      person.nameKey = nameKey;
      person.updatedAt = now;
      person.descriptors = [...(person.descriptors ?? []), ...descriptors].slice(
        -MAX_SAMPLES_PER_PERSON,
      );
      store.put(person);
      byName.set(nameKey, person);
    }

    await transactionDone(tx);
  }
}
