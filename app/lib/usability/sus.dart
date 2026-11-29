import 'package:bylwapp/l10n/gen/app_localizations.dart';

class SusResponse {
  const SusResponse(this.answers);

  final List<int> answers;

  double? get score {
    if (answers.length != 10 || answers.any((item) => item < 1 || item > 5)) {
      return null;
    }
    var sum = 0;
    for (var i = 0; i < 10; i++) {
      sum += i.isEven ? answers[i] - 1 : 5 - answers[i];
    }
    return 2.5 * sum;
  }
}

/// The ten SUS statements in questionnaire order.
List<String> susPrompts(AppLocalizations l) => [
  l.susQ1,
  l.susQ2,
  l.susQ3,
  l.susQ4,
  l.susQ5,
  l.susQ6,
  l.susQ7,
  l.susQ8,
  l.susQ9,
  l.susQ10,
];
