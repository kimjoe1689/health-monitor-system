import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:bylwapp/account/account_client.dart';
import 'package:bylwapp/account/account_store.dart';
import 'package:bylwapp/account/google_account.dart';
import 'package:bylwapp/account/google_email.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/screens/account_screen.dart';

const config = GoogleAuthConfig(enabled: true, startPath: '/google/start');

/// The account page with a server and a browser that the test controls.
class _App {
  _App({required this.finish, this.startPath = '/google/start'});

  /// What the server answers to the ticket.
  final (int, Map<String, Object>) finish;
  final String? startPath;
  final store = MemoryAccountStore();
  final opened = <Uri>[];
  final posts = <(String, Map<String, dynamic>)>[];
  final _links = StreamController<Uri>();

  Future<void> open(WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    addTearDown(_links.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: appLocales,
        home: AccountScreen(
          store: store,
          links: _links.stream,
          openBrowser: (uri) async {
            opened.add(uri);
            return true;
          },
          client: AccountClient(
            baseUrl: 'https://example.test',
            httpClient: MockClient(_serve),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<http.Response> _serve(http.Request request) async {
    if (request.method == 'GET') {
      return http.Response(
        jsonEncode({'enabled': true, 'google_start_path': startPath}),
        200,
      );
    }
    final body = jsonDecode(request.body) as Map<String, dynamic>;
    posts.add((request.url.path, body));
    if (request.url.path.endsWith('/finish')) {
      return http.Response(jsonEncode(finish.$2), finish.$1);
    }
    return http.Response(
      jsonEncode({
        'token': 'tok',
        'email': 'ada@gmail.com',
        'display_name': 'Ada',
        'role': body['role'] ?? 'patient',
        'audience': 'client',
      }),
      200,
    );
  }

  Future<void> answer(WidgetTester tester, String state) async {
    _links.add(Uri.parse('bylwapp://auth?ticket=ticket-1&state=$state'));
    await tester.pumpAndSettle();
  }
}

void main() {
  test('gmail addresses are normalized and other domains are rejected', () {
    expect(normalizeGoogleEmail('  Ada@Gmail.com '), 'ada@gmail.com');
    expect(normalizeGoogleEmail('ada@googlemail.com'), 'ada@googlemail.com');
    expect(normalizeGoogleEmail('ada@example.com'), isNull);
    expect(normalizeGoogleEmail('a..b@gmail.com'), isNull);
    expect(loginAccountName(' Patient 1 '), 'patient1');
    expect(loginAccountName('Doctor2'), 'doctor2');
    expect(accountRoles, ['patient', 'doctor', 'caregiver']);
  });

  test('the start link carries the hash of the secret, not the secret', () {
    final attempt = GoogleAttempt();
    final uri = attempt.startUri('https://example.test/', config);
    expect(uri.origin, 'https://example.test');
    expect(uri.path, '/google/start');
    expect(
      uri.queryParameters['challenge'],
      sha256.convert(utf8.encode(attempt.verifier)).toString(),
    );
    expect(uri.toString(), isNot(contains(attempt.verifier)));
    expect(attempt.verifier, isNot(GoogleAttempt().verifier));
  });

  test('a stored attempt works once and only for its own state', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await GoogleAttempt.take('anything'), isNull);
    final attempt = GoogleAttempt(registerRole: 'patient', name: 'Ada');
    await attempt.save();
    expect(await GoogleAttempt.take(null), isNull);
    expect(await GoogleAttempt.take('other'), isNull);
    final taken = await GoogleAttempt.take(attempt.state);
    expect(taken?.verifier, attempt.verifier);
    expect(taken?.registerRole, 'patient');
    expect(taken?.name, 'Ada');
    expect(await GoogleAttempt.take(attempt.state), isNull);
  });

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

  testWidgets('a new doctor account is created with Google', (tester) async {
    final app = _App(
      finish: (
        404,
        {
          'error': 'account not bound',
          'email': 'doc@gmail.com',
          'account_exists': false,
        },
      ),
    );
    await app.open(tester);
    expect(find.byKey(const ValueKey('account-password')), findsNothing);
    await tester.tap(find.text('Doctor'));
    await tester.enterText(find.byKey(const ValueKey('account-name')), 'Doc');
    await tester.tap(find.text('Create account with Google'));
    await tester.pumpAndSettle();
    final state = app.opened.single.queryParameters['state']!;

    // A link that this phone did not ask for does nothing.
    await app.answer(tester, 'someone-else');
    expect(app.posts, isEmpty);

    await app.answer(tester, state);
    expect(app.posts.map((post) => post.$1), [
      '/api/v1/auth/google/finish',
      '/api/v1/auth/register',
    ]);
    final body = app.posts.last.$2;
    expect(body['role'], 'doctor');
    expect(body['display_name'], 'Doc');
    expect(body['ticket'], 'ticket-1');
    expect(
      sha256.convert(utf8.encode(body['verifier'] as String)).toString(),
      app.opened.single.queryParameters['challenge'],
    );
    expect(app.store.session?.role, 'doctor');
  });

  testWidgets('an account with this address asks for its password once', (
    tester,
  ) async {
    final app = _App(
      finish: (
        404,
        {
          'error': 'account not bound',
          'email': 'ada@gmail.com',
          'account_exists': true,
        },
      ),
    );
    await app.open(tester);
    await tester.tap(find.text('Create account with Google'));
    await tester.pumpAndSettle();
    await app.answer(tester, app.opened.single.queryParameters['state']!);
    expect(find.text('Bind an existing account'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'patient-pass');
    await tester.tap(find.text('Bind'));
    await tester.pumpAndSettle();
    expect(app.posts.last.$1, '/api/v1/auth/google/bind');
    expect(app.posts.last.$2['username'], 'ada@gmail.com');
    expect(app.store.session?.token, 'tok');
  });

  testWidgets('sign-in with an unknown Google account does not create one', (
    tester,
  ) async {
    final app = _App(
      finish: (
        404,
        {
          'error': 'account not bound',
          'email': 'new@gmail.com',
          'account_exists': false,
        },
      ),
    );
    await app.open(tester);
    await tester.tap(find.text('Sign in').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Sign in with Google'));
    await tester.pumpAndSettle();
    await app.answer(tester, app.opened.single.queryParameters['state']!);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(app.posts.length, 1);
    expect(
      find.textContaining('No account uses this Google account'),
      findsOneWidget,
    );
    expect(app.store.session, isNull);
  });

  testWidgets('a refused ticket is a Google error, not a wrong password', (
    tester,
  ) async {
    final app = _App(finish: (401, {'error': 'google sign-in expired'}));
    await app.open(tester);
    await tester.tap(find.text('Create account with Google'));
    await tester.pumpAndSettle();
    await app.answer(tester, app.opened.single.queryParameters['state']!);
    expect(find.text('Google sign-in did not finish'), findsOneWidget);
  });

  testWidgets(
    'password sign-in works on a server without the new Google start page',
    (tester) async {
      final app = _App(finish: (500, {}), startPath: null);
      await app.open(tester);
      await tester.tap(find.text('Create account with Google'));
      await tester.pumpAndSettle();
      expect(app.opened, isEmpty);
      expect(find.byKey(const ValueKey('account-error')), findsOneWidget);
      await tester.tap(find.text('Sign in').first);
      await tester.pumpAndSettle();
      expect(find.text('Sign in with Google'), findsNothing);
      await tester.enterText(
        find.byKey(const ValueKey('account-email')),
        'Ada@Gmail.com',
      );
      await tester.enterText(
        find.byKey(const ValueKey('account-password')),
        'patient-pass',
      );
      await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
      await tester.pumpAndSettle();
      expect(app.posts.single.$1, '/api/v1/auth/login');
      expect(app.posts.single.$2['email'], 'ada@gmail.com');
      expect(app.store.session?.token, 'tok');
    },
  );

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
    await tester.tap(find.byType(TextButton).last);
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
