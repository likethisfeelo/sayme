/**
 * 테스트용 인메모리 DynamoDB DocumentClient 흉내 (pk/sk + GSI gsi1)
 * 지원: Put(+attribute_not_exists), Get, Delete, Query(pk [AND begins_with(sk)] / gsi1pk, ScanIndexForward)
 */
const { PutCommand, GetCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const clone = (v) => JSON.parse(JSON.stringify(v));

function createFakeDb() {
  const rows = new Map(); // `${pk}\u0000${sk}` → item
  const key = (pk, sk) => `${pk}\u0000${sk}`;
  return {
    rows,
    async send(cmd) {
      const input = cmd.input;
      if (cmd instanceof PutCommand) {
        const k = key(input.Item.pk, input.Item.sk);
        if (input.ConditionExpression?.includes('attribute_not_exists') && rows.has(k)) {
          const e = new Error('conditional failed'); e.name = 'ConditionalCheckFailedException'; throw e;
        }
        rows.set(k, clone(input.Item));
        return {};
      }
      if (cmd instanceof GetCommand) {
        const it = rows.get(key(input.Key.pk, input.Key.sk));
        return { Item: it ? clone(it) : undefined };
      }
      if (cmd instanceof DeleteCommand) {
        rows.delete(key(input.Key.pk, input.Key.sk));
        return {};
      }
      if (cmd instanceof QueryCommand) {
        const v = input.ExpressionAttributeValues;
        let items;
        if (input.IndexName) {
          if (input.IndexName !== 'gsi1') throw new Error('index missing');
          items = [...rows.values()].filter((i) => i.gsi1pk === v[':p']).sort((a, b) => a.gsi1sk.localeCompare(b.gsi1sk));
        } else {
          items = [...rows.values()].filter((i) => i.pk === v[':pk'] && (!input.KeyConditionExpression.includes('begins_with') || i.sk.startsWith(v[':sk'])))
            .sort((a, b) => a.sk.localeCompare(b.sk));
        }
        if (input.ScanIndexForward === false) items.reverse();
        return { Items: clone(items) };
      }
      throw new Error(`unsupported command ${cmd.constructor.name}`);
    },
  };
}

module.exports = { createFakeDb };
