const { neon } = require('@neondatabase/serverless');
const { drizzle } = require('drizzle-orm/neon-http');
const schema = require('./schema');

// Neon serverless driver requires the postgresql:// protocol and a valid host format
const dbUrl = process.env.DATABASE_URL || 'postgresql://dbuser:dbpassword@dummy-host.neon.tech/dbname';
const sql = neon(dbUrl);
const db = drizzle(sql, { schema });

module.exports = { db };
