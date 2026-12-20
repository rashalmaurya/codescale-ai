require('dotenv').config();

module.exports = {
  development: {
    client: 'sqlite3',
    connection: {
      filename: process.env.DATABASE_URL || './dev.sqlite3'
    },
    useNullAsDefault: true,
    migrations: {
      directory: './migrations'
    },
    pool: {
      afterCreate: (conn, done) => {
        // Enable foreign keys for SQLite
        conn.run('PRAGMA foreign_keys = ON', done);
      }
    }
  },

  // You can add a production config (e.g., PostgreSQL) later
};