import 'package:material_ui/material_ui.dart';

import 'package:bylwapp/l10n/l10n.dart';
import 'package:bylwapp/screens/study_screens.dart';

class ResearchPage extends StatelessWidget {
  const ResearchPage({super.key, required this.study});

  final StudyBundle? study;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(l.researchTitle, style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: 6),
        Text(l.researchIntro),
        const SizedBox(height: 12),
        _Entry(
          icon: Icons.fact_check_outlined,
          title: l.researchLedger,
          subtitle: l.researchLedgerHint,
          onTap: study == null
              ? null
              : () => _open(context, LedgerScreen(study: study!)),
        ),
        _Entry(
          icon: Icons.quiz_outlined,
          title: l.researchSus,
          subtitle: l.researchSusHint,
          onTap: study == null
              ? null
              : () => _open(context, SusScreen(study: study!)),
        ),
        _Entry(
          icon: Icons.timer_outlined,
          title: l.taskTitle,
          subtitle: l.researchTaskHint,
          onTap: study == null
              ? null
              : () => _open(context, TaskLogScreen(study: study!)),
        ),
        Card(
          margin: const EdgeInsets.only(bottom: 8),
          child: ListTile(
            leading: const Icon(Icons.file_download_outlined),
            title: Text(l.researchExport),
            subtitle: Text(l.researchExportHint),
          ),
        ),
      ],
    );
  }

  void _open(BuildContext context, Widget page) {
    Navigator.of(context)
        .push(MaterialPageRoute<void>(builder: (context) => page));
  }
}

class _Entry extends StatelessWidget {
  const _Entry({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: Icon(icon),
        title: Text(title),
        subtitle: Text(subtitle),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      ),
    );
  }
}
