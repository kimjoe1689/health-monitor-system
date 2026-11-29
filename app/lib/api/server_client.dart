import 'package:http/http.dart' as http;

class ServerException implements Exception {
  ServerException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

/// Health probe for the settings and home pages. Uploads go through
/// SyncWorker and the /api/v1 event log.
class ServerClient {
  ServerClient({required this.baseUrl, http.Client? httpClient})
    : _client = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _client;

  Future<void> checkHealth() async {
    final response = await _client
        .get(_uri('/health'))
        .timeout(const Duration(seconds: 8));
    if (response.statusCode != 200) {
      throw ServerException(
        'health check failed (${response.statusCode})',
        statusCode: response.statusCode,
      );
    }
  }

  Uri _uri(String path) {
    final root = baseUrl.endsWith('/')
        ? baseUrl.substring(0, baseUrl.length - 1)
        : baseUrl;
    return Uri.parse('$root$path');
  }
}
