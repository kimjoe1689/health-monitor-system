import 'package:sqflite/sqflite.dart';

/// Pragmas shared by every app database, applied in `onConfigure`.
///
/// WAL lets the UI read while a BLE callback or the upload queue writes.
/// busy_timeout covers a second connection to the same file (tests, a
/// background isolate) instead of failing at once with SQLITE_BUSY.
/// journal_mode and busy_timeout return a row, so Android needs rawQuery.
Future<void> configureDatabase(Database db) async {
  await db.rawQuery('PRAGMA journal_mode = WAL');
  await db.rawQuery('PRAGMA busy_timeout = 5000');
  await db.execute('PRAGMA synchronous = NORMAL');
  await db.execute('PRAGMA foreign_keys = ON');
}
