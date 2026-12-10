import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/account/google_account.dart';
import 'package:bylwapp/account/google_email.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/screens/account_screen.dart';

void main() {
  test('gmail addresses are normalized and other domains are rejected', () {
    expect(normalizeGoogleEmail('  Ada@Gmail.com '), 'ada@gmail.com');
    expect(normalizeGoogleEmail('ada@googlemail.com'), 'ada@googlemail.com');
    expect(normalizeGoogleEmail('ada@example.com'), isNull);
    expect(normalizeGoogleEmail('a..b@gmail.com'), isNull);
    expect(loginAccountName(' Patient 1 '), 'patient1');
    expect(loginAccountName('Doctor2'), 'doctor2');
    final uri = googleAuthUri(
      const GoogleAuthConfig(
        enabled: true,
        webClientId: 'web.apps.googleusercontent.com',
        androidClientId: '',
        iosClientId: '',
        redirectUri: 'https://health.zzjteacher.com/google/callback',
      ),
      'state-1',
    );
    expect(uri.host, 'accounts.google.com');
    expect(uri.queryParameters['prompt'], 'select_account');
    expect(uri.queryParameters['redirect_uri'], 'https://health.zzjteacher.com/google/callback');
    expect(uri.queryParameters['client_id'], 'web.apps.googleusercontent.com');
    expect(accountRoles, ['patient', 'doctor', 'caregiver']);
  });

  test(
    'register and login map 409 and 400 without throwing out of the client',
    () async {
      final client = AccountClient(
        baseUrl: 'https://example.test',
        httpClient: MockClient((request) async {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          if (body['email'] == 'taken@gmail.com') {
            return http.Response(
              jsonEncode({'error': 'email already registered'}),
              409,
            );
          }
          if (body['role'] == 'admin') {
            return http.Response(
              jsonEncode({'error': 'role is not allowed'}),
              400,
            );
          }
          return http.Response(
            jsonEncode({
              'token': 'tok',
              'email': body['email'],
              'display_name': 'Ada',
              'role': body['role'] ?? 'patient',
            }),
            request.url.path.endsWith('register') ? 201 : 200,
          );
        }),
      );
      final taken = client.register(
        email: 'taken@gmail.com',
        password: 'patient-pass',
        role: 'patient',
        displayName: 'Ada',
      );
      expect(
        (await taken.then<AccountException?>(
          (_) => null,
          onError: (e) => e as AccountException,
        ))?.statusCode,
        409,
      );
      final role = client.register(
        email: 'ada@gmail.com',
        password: 'patient-pass',
        role: 'admin',
        displayName: 'Ada',
      );
      expect(
        (await role.then<AccountException?>(
          (_) => null,
          onError: (e) => e as AccountException,
        ))?.statusCode,
        400,
      );
      final session = await client.login(
        email: 'ada@gmail.com',
        password: 'patient-pass',
      );
      expect(session.token, 'tok');
      expect(session.role, 'patient');
    },
  );

  test('a console session is not an app sign-in', () async {
    final client = AccountClient(
      baseUrl: 'https://example.test',
      httpClient: MockClient((request) async {
        return http.Response(
          jsonEncode({
            'token': 'staff',
            'username': 'admin',
            'role': 'admin',
            'audience': 'console',
          }),
          200,
        );
      }),
    );
    expect(
      client.login(email: 'ada@gmail.com', password: 'patient-pass'),
      throwsA(isA<AccountException>()),
    );
  });

  testWidgets('role picker selects doctor and a bad email stays on the page', (
    tester,
  ) async {
    final store = MemoryAccountStore();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: AccountScreen(
          store: store,
          client: AccountClient(
            baseUrl: 'https://example.test',
            httpClient: MockClient((request) async {
              if (request.method == 'GET') {
                return http.Response(
                  jsonEncode({'enabled': true, 'google_web_client_id': 'web'}),
                  200,
                );
              }
              final body = jsonDecode(request.body) as Map<String, dynamic>;
              expect(body['role'], 'doctor');
              return http.Response(
                jsonEncode({
                  'token': 'tok',
                  'email': body['email'],
                  'display_name': body['display_name'],
                  'role': 'doctor',
                }),
                201,
              );
            }),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Doctor'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('account-email')),
      'not-gmail',
    );
    await tester.enterText(
      find.byKey(const ValueKey('account-password')),
      'patient-pass',
    );
    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('account-error')), findsOneWidget);
    expect(store.session, isNull);

    await tester.enterText(
      find.byKey(const ValueKey('account-email')),
      'Doc@Gmail.com',
    );
    await tester.tap(find.text('Create account'));
    await tester.pumpAndSettle();
    expect(store.session?.email, 'doc@gmail.com');
    expect(store.session?.role, 'doctor');
  });

  testWidgets('Arabic keeps the email field left to right', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ar'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: AccountScreen(
          store: MemoryAccountStore(),
          client: AccountClient(
            baseUrl: 'https://example.test',
            httpClient: MockClient((request) async {
              return http.Response(jsonEncode({'enabled': false}), 200);
            }),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final field = tester.widget<TextField>(
      find.byKey(const ValueKey('account-email')),
    );
    expect(
      Directionality.of(tester.element(find.byWidget(field))),
      TextDirection.ltr,
    );
    expect(
      Directionality.of(tester.element(find.byType(Scaffold))),
      TextDirection.rtl,
    );
  });
}
