import { ObjectId, Binary } from 'mongodb';
import { encodeStateAsUpdate, mergeUpdates } from 'yjs';

const projection = { state: 0, revision: 0 };
export const objectId = (value) => /^[0-9a-f]{24}$/.test(value) ? new ObjectId(value) : null;

export function serialize(row) {
  return {
    id: String(row._id), orgId: row.orgId, type: row.type, title: row.title,
    createdBy: row.createdBy, updatedAt: row.updatedAt,
  };
}

export class Documents {
  constructor(collection) {
    this.collection = collection;
  }

  list(orgId) {
    return this.collection.find({ orgId }, { projection }).sort({ updatedAt: -1 }).toArray();
  }

  async add(orgId, title, type, userId) {
    const row = { orgId, title, type, createdBy: userId, updatedAt: new Date(), revision: 0 };
    const result = await this.collection.insertOne(row);
    return serialize({ ...row, _id: result.insertedId });
  }

  get(id) {
    return this.collection.findOne({ _id: id }, { projection });
  }

  async rename(id, title) {
    const changed = await this.collection.findOneAndUpdate({ _id: id },
      { $set: { title, updatedAt: new Date() } }, { returnDocument: 'after', projection });
    return changed ? serialize(changed) : null;
  }

  delete(id) {
    return this.collection.deleteOne({ _id: id });
  }

  async state(id) {
    const row = await this.collection.findOne({ _id: id }, { projection: { state: 1 } });
    if (!row) throw new Error('Document no longer exists');
    return row.state?.value();
  }

  async save(id, document) {
    const update = encodeStateAsUpdate(document);
    for (;;) {
      const previous = await this.collection.findOne({ _id: id }, { projection: { state: 1, revision: 1 } });
      if (!previous) return;
      const state = previous.state ? mergeUpdates([previous.state.value(), update]) : update;
      if (state.byteLength > 8 * 1024 * 1024) throw new Error('Document exceeds storage limit');
      const changed = await this.collection.updateOne({ _id: id, revision: previous.revision },
        { $set: { state: new Binary(state), updatedAt: new Date() }, $inc: { revision: 1 } });
      if (changed.modifiedCount === 1) return;
    }
  }
}
