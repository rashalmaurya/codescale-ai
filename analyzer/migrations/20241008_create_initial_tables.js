exports.up = async function (knex) {
  // Users
  await knex.schema.createTable('users', (table) => {
    table.increments('id').primary();
    table.string('email').notNullable().unique();
    table.string('password_hash').notNullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.timestamp('updated_at').defaultTo(knex.fn.now());
  });

  // User profiles
  await knex.schema.createTable('user_profiles', (table) => {
    table.integer('user_id').primary().references('id').inTable('users').onDelete('CASCADE');
    table.string('display_name');
    table.string('avatar_url');
    table.text('bio');
    table.timestamp('updated_at').defaultTo(knex.fn.now());
  });

  // User settings
  await knex.schema.createTable('user_settings', (table) => {
    table.integer('user_id').primary().references('id').inTable('users').onDelete('CASCADE');
    table.string('theme').defaultTo('light');
    table.string('language').defaultTo('en');
    table.boolean('notifications_enabled').defaultTo(true);
    table.timestamp('updated_at').defaultTo(knex.fn.now());
  });

  // Sessions (refresh‑token storage)
  await knex.schema.createTable('sessions', (table) => {
    table.increments('id').primary();
    table.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    table.string('refresh_token').notNullable().unique();
    table.timestamp('expires_at').notNullable();
    table.timestamp('created_at').defaultTo(knex.fn.now());
    table.string('ip_address');
    table.string('user_agent');
  });
};

exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('sessions');
  await knex.schema.dropTableIfExists('user_settings');
  await knex.schema.dropTableIfExists('user_profiles');
  await knex.schema.dropTableIfExists('users');
};