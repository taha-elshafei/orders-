/**
 * Users repository (T017) — the only place the users table is queried.
 * Returns mapped domain entities; email comparisons are case-insensitive.
 */
import type { Knex } from 'knex';
import { internalError } from '../../../lib/error/app-error.js';
import type { Role } from './users.enums.js';
import type { NewUser, User } from './user.entity.js';

type UserRow = {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  email_verified_at: Date | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

function mapRow(row: UserRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    emailVerifiedAt: row.email_verified_at === null ? null : new Date(row.email_verified_at),
    isActive: row.is_active,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export class UsersRepository {
  constructor(private readonly db: Knex) {}

  async findById(id: string): Promise<User | null> {
    const row = (await this.db('users').where({ id }).first()) as UserRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** Case-insensitive lookup (emails are stored lower-cased; FR-003). */
  async findByEmail(email: string): Promise<User | null> {
    const row = (await this.db('users')
      .whereRaw('lower(email) = ?', [email.toLowerCase()])
      .first()) as UserRow | undefined;
    return row ? mapRow(row) : null;
  }

  /** Persists a new user. Race-safety comes from the DB unique index on lower(email). */
  async create(user: NewUser): Promise<User> {
    const rows = (await this.db('users')
      .insert({
        id: user.id,
        name: user.name,
        email: user.email.toLowerCase(),
        password_hash: user.passwordHash,
        role: user.role,
        email_verified_at: user.emailVerifiedAt,
      })
      .returning('*')) as UserRow[];
    const row = rows[0];
    if (!row) throw internalError('Failed to read the inserted user row.');
    return mapRow(row);
  }

  async markVerified(id: string, trx?: Knex.Transaction): Promise<User | null> {
    const executor = trx ?? this.db;
    const rows = (await executor('users')
      .where({ id })
      .update({ email_verified_at: executor.fn.now(), updated_at: executor.fn.now() })
      .returning('*')) as UserRow[];
    const row = rows[0];
    return row ? mapRow(row) : null;
  }

  async setPassword(id: string, passwordHash: string, trx?: Knex.Transaction): Promise<User | null> {
    const executor = trx ?? this.db;
    const rows = (await executor('users')
      .where({ id })
      .update({ password_hash: passwordHash, updated_at: executor.fn.now() })
      .returning('*')) as UserRow[];
    const row = rows[0];
    return row ? mapRow(row) : null;
  }

  async setActive(id: string, isActive: boolean): Promise<User | null> {
    const rows = (await this.db('users')
      .where({ id })
      .update({ is_active: isActive, updated_at: this.db.fn.now() })
      .returning('*')) as UserRow[];
    const row = rows[0];
    return row ? mapRow(row) : null;
  }
}
