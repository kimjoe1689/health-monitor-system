import 'dart:async';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'package:bylwapp/api/device_pairing.dart';
import 'package:bylwapp/api/server_client.dart';
import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/l10n/gen/app_localizations.dart';
import 'package:bylwapp/sync/sync_worker.dart';

/// User-facing text for an exception from the network or sync layers.
String describeError(AppLocalizations l, Object error) {
  if (error is SyncGaveUp) return describeError(l, error.cause);
  if (error is BleUserError) return error.message;
  if (error is TimeoutException) return l.errorTimeout;
  if (error is SocketException || error is http.ClientException) {
    return l.errorNetwork;
  }
  if (error is ServerException && error.statusCode != null) {
    return l.errorServerStatus(error.statusCode!);
  }
  if (error is PairingException && error.statusCode != null) {
    return l.errorServerStatus(error.statusCode!);
  }
  if (error is IngestException) {
    if (error.statusCode == 503 || error.statusCode == 429) return l.errorBusy;
    return l.errorServerStatus(error.statusCode);
  }
  return l.errorUnexpected('$error');
}
