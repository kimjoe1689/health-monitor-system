import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/ble/ble_client.dart';
import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/settings/settings_store.dart';

class DebugScreen extends StatefulWidget {
  const DebugScreen({super.key, required this.ble, this.prefs});

  final BleClient ble;
  final CollectorPrefs? prefs;

  @override
  State<DebugScreen> createState() => _DebugScreenState();
}

class _DebugScreenState extends State<DebugScreen> {
  final List<BleTrace> _rows = [];
  StreamSubscription<BleTrace>? _sub;
  late final TextEditingController _id = TextEditingController(
    text: widget.prefs?.collectorId ?? '',
  );
  late final TextEditingController _token = TextEditingController(
    text: widget.prefs?.deviceToken ?? '',
  );

  @override
  void initState() {
    super.initState();
    _sub = widget.ble.traces.listen((trace) {
      if (!mounted) return;
      setState(() {
        _rows.insert(0, trace);
        if (_rows.length > 200) {
          _rows.removeLast();
        }
      });
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    _id.dispose();
    _token.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final prefs = widget.prefs;
    return Scaffold(
      appBar: AppBar(title: Text(l.settingsBleDebug)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(l.debugIntro),
          if (prefs != null) ...[
            TextField(
              controller: _id,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: l.debugCollectorId),
              onChanged: (value) => prefs.collectorId = value,
            ),
            TextField(
              controller: _token,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: l.debugDeviceToken),
              onChanged: (value) => prefs.deviceToken = value,
            ),
            SwitchListTile(
              title: Text(l.debugFaultNetwork),
              value: prefs.faultNetworkDown,
              onChanged: (value) =>
                  setState(() => prefs.faultNetworkDown = value),
            ),
            SwitchListTile(
              title: Text(l.debugFaultTimeout),
              value: prefs.faultTimeoutAfterCommit,
              onChanged: (value) =>
                  setState(() => prefs.faultTimeoutAfterCommit = value),
            ),
            SwitchListTile(
              title: Text(l.debugFaultClock),
              value: prefs.faultClockSkew,
              onChanged: (value) =>
                  setState(() => prefs.faultClockSkew = value),
            ),
          ],
          for (final row in _rows)
            ListTile(
              title: Text(
                '${row.direction.toUpperCase()} ${row.characteristicUuid}',
              ),
              subtitle: Text(row.hex),
            ),
        ],
      ),
    );
  }
}
