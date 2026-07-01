const VALUE_TYPES = Object.freeze({
  UNDEFINED: "0",
  NULL: "1",
  BOOLEAN_TRUE: "2",
  BOOLEAN_FALSE: "3",
  NUMBER: "4",
  BIGINT: "5",
  STRING: "6",
  SYMBOL: "7",
  FUNCTION: "8",
  OBJECT: "9",
  ARRAY: "a",
  ENTITY: "A"
});

const ENTITY_TYPES = Object.freeze({
  USER: "G",
  USER_SOCKET: "H",
  USER_CHANNEL: "I",
  CHANNEL: "J",
  COUNTER: "P",
  ALERT: "Q"
});

const ENTITY_SPECS = Object.freeze({
  [ENTITY_TYPES.USER]: ["id", "name", "profile_url", "property", "extra"],
  [ENTITY_TYPES.USER_SOCKET]: ["connection_id", "socket_id", "remote_addr"],
  [ENTITY_TYPES.USER_CHANNEL]: ["channel_id", "permission", "property", "extra"],
  [ENTITY_TYPES.CHANNEL]: ["id", "name", "profile_url", "property", "user_id", "access_modifier", "extra", "created_at"],
  [ENTITY_TYPES.COUNTER]: ["channel_id", "user", "user_socket", "guest", "inspector", "owner_exists"],
  [ENTITY_TYPES.ALERT]: ["code", "reason"]
});

function parseHexLength(input, index) {
  return Number.parseInt(input.slice(index, index + 3), 16);
}

function parseArrayBody(body) {
  const values = [];
  let cursor = 0;

  while (cursor < body.length) {
    const type = body.charAt(cursor++);

    if (type === VALUE_TYPES.UNDEFINED) {
      values.push(undefined);
      continue;
    }

    if (type === VALUE_TYPES.NULL) {
      values.push(null);
      continue;
    }

    if (type === VALUE_TYPES.BOOLEAN_TRUE) {
      values.push(true);
      continue;
    }

    if (type === VALUE_TYPES.BOOLEAN_FALSE) {
      values.push(false);
      continue;
    }

    const length = parseHexLength(body, cursor);
    cursor += 3;
    const content = body.slice(cursor, cursor + length);
    cursor += length;

    if (type === VALUE_TYPES.NUMBER || type === VALUE_TYPES.BIGINT) {
      values.push(Number.parseInt(content, 10));
      continue;
    }

    if (type === VALUE_TYPES.ENTITY) {
      values.push(content);
      continue;
    }

    values.push(content);
  }

  return values;
}

function parseEntity(entityString) {
  if (!entityString || entityString.length < 4) {
    return null;
  }

  const marker = entityString.charAt(0);
  const spec = ENTITY_SPECS[marker];

  if (!spec) {
    return {
      type: marker,
      raw: entityString
    };
  }

  const bodyLength = parseHexLength(entityString, 1);

  if (!Number.isFinite(bodyLength) || entityString.length - 4 !== bodyLength) {
    return null;
  }

  const entity = {
    type: marker,
    raw: entityString
  };

  let cursor = 4;

  for (const fieldName of spec) {
    const valueType = entityString.charAt(cursor++);

    if (valueType === VALUE_TYPES.UNDEFINED) {
      entity[fieldName] = undefined;
      continue;
    }

    if (valueType === VALUE_TYPES.NULL) {
      entity[fieldName] = null;
      continue;
    }

    if (valueType === VALUE_TYPES.BOOLEAN_TRUE) {
      entity[fieldName] = true;
      continue;
    }

    if (valueType === VALUE_TYPES.BOOLEAN_FALSE) {
      entity[fieldName] = false;
      continue;
    }

    const length = parseHexLength(entityString, cursor);
    cursor += 3;
    const content = entityString.slice(cursor, cursor + length);
    cursor += length;

    if (valueType === VALUE_TYPES.NUMBER || valueType === VALUE_TYPES.BIGINT) {
      entity[fieldName] = Number.parseInt(content, 10);
      continue;
    }

    if (valueType === VALUE_TYPES.ARRAY) {
      entity[fieldName] = parseArrayBody(content);
      continue;
    }

    entity[fieldName] = content;
  }

  return entity;
}

function parseEntityBundle(bundleString) {
  const result = {};
  let cursor = 0;

  while (cursor < String(bundleString || "").length - 4) {
    const marker = bundleString.charAt(cursor);
    const length = parseHexLength(bundleString, cursor + 1);

    if (!Number.isFinite(length)) {
      break;
    }

    const entityString = bundleString.slice(cursor, cursor + 4 + length);
    const parsed = parseEntity(entityString);

    switch (marker) {
      case ENTITY_TYPES.USER:
        result.user = parsed;
        break;
      case ENTITY_TYPES.USER_SOCKET:
        result.user_socket = parsed;
        break;
      case ENTITY_TYPES.USER_CHANNEL:
        result.user_channel = parsed;
        break;
      case ENTITY_TYPES.CHANNEL:
        result.channel = parsed;
        break;
      case ENTITY_TYPES.COUNTER:
        result.counter = parsed;
        break;
      case ENTITY_TYPES.ALERT:
        result.alert = parsed;
        break;
      default:
        if (!result.unknown) {
          result.unknown = [];
        }

        result.unknown.push(parsed || { type: marker, raw: entityString });
        break;
    }

    cursor += 4 + length;
  }

  return result;
}

module.exports = {
  ENTITY_TYPES,
  parseEntity,
  parseEntityBundle
};
