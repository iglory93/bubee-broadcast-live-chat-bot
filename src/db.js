const { MongoClient } = require("mongodb");
const { config } = require("./config");

let clientPromise = null;

async function getMongoClient() {
  if (!clientPromise) {
    const client = new MongoClient(config.mongoUri);
    clientPromise = client.connect();
  }

  return clientPromise;
}

async function getDb() {
  const client = await getMongoClient();
  return client.db(config.mongoDbName);
}

async function closeDb() {
  if (!clientPromise) {
    return;
  }

  const client = await clientPromise;
  await client.close();
  clientPromise = null;
}

module.exports = {
  getDb,
  closeDb
};
