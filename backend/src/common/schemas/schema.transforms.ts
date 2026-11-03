type JsonDocument = Record<string, any>;

export const baseToJSON = {
  transform: (_doc: unknown, ret: JsonDocument) => {
    delete ret.__v;
    delete ret.passwordHash;
    return ret;
  },
};

// Reference collections use the official dataset id as _id; the API exposes it as id.
export const referenceToJSON = {
  transform: (_doc: unknown, ret: JsonDocument) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
};
