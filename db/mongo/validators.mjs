// ReliefNet — MongoDB $jsonSchema validators (Field Reports)
// Applied with validationLevel "strict" and validationAction "error", so an
// invalid document is rejected by the database server, not just by the API.

export const INCIDENT_TYPES = ['flood', 'fire', 'typhoon', 'earthquake', 'landslide'];
export const INCIDENT_STATUSES = ['reported', 'approved', 'dispatched', 'closed'];
export const DISPATCH_STATUSES = ['en_route', 'delivered', 'cancelled'];

export const incidentsValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['type', 'title', 'location', 'severity', 'status', 'needs', 'timeline', 'reportedAt'],
    properties: {
      type: { enum: INCIDENT_TYPES, description: 'kind of disaster' },
      title: { bsonType: 'string', minLength: 3, maxLength: 140 },
      location: {
        bsonType: 'object',
        required: ['barangay', 'municipality'],
        properties: {
          barangay: { bsonType: 'string', minLength: 1 },
          municipality: { bsonType: 'string', minLength: 1 },
          coordinates: {
            bsonType: 'object',
            required: ['lat', 'lng'],
            properties: {
              lat: { bsonType: ['double', 'int'], minimum: -90, maximum: 90 },
              lng: { bsonType: ['double', 'int'], minimum: -180, maximum: 180 },
            },
          },
        },
      },
      severity: { bsonType: 'int', minimum: 1, maximum: 5 },
      status: { enum: INCIDENT_STATUSES },
      affectedFamilies: { bsonType: 'int', minimum: 0 },
      // Flexible, disaster-specific fields (waterLevelCm for floods, housesBurned for fires, ...)
      details: { bsonType: 'object' },
      needs: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['item', 'quantity'],
          properties: {
            item: { bsonType: 'string', minLength: 1 },
            quantity: { bsonType: 'int', minimum: 1 },
          },
        },
      },
      timeline: {
        bsonType: 'array',
        items: {
          bsonType: 'object',
          required: ['at', 'action'],
          properties: {
            at: { bsonType: 'date' },
            action: { bsonType: 'string', minLength: 1 },
            by: { bsonType: 'string' },
            note: { bsonType: 'string' },
          },
        },
      },
      reportedAt: { bsonType: 'date' },
    },
  },
};

export const dispatchesValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['incidentId', 'packs', 'vehicle', 'team', 'status', 'dispatchedAt'],
    properties: {
      incidentId: { bsonType: 'objectId' },
      // packs must be a positive integer: a negative value is the failure-demo trigger
      packs: { bsonType: 'int', minimum: 1, maximum: 5000 },
      vehicle: { bsonType: 'string', minLength: 1 },
      team: { bsonType: 'string', minLength: 1 },
      status: { enum: DISPATCH_STATUSES },
      notes: { bsonType: 'string' },
      dispatchedAt: { bsonType: 'date' },
    },
  },
};

export const auditValidator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['event', 'outcome', 'createdAt'],
    properties: {
      txId: { bsonType: ['string', 'null'] },
      event: { bsonType: 'string' },
      outcome: { enum: ['ok', 'error', 'committed', 'rolled_back', 'expired'] },
      detail: { bsonType: 'object' },
      createdAt: { bsonType: 'date' },
    },
  },
};

export const COLLECTIONS = {
  incidents: incidentsValidator,
  dispatches: dispatchesValidator,
  audit_log: auditValidator,
};
