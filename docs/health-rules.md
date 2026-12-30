# Health rules: how a reading gets its status

Rule set 1.1.0, 2026-12-30. **Pending medical validation.** No doctor has reviewed these limits yet.

A status is display information about one reading. It is not a diagnosis, and it gives no treatment and no dose.

## One rule set

`server/internal/rules/health-rules.json` holds every limit, unit, range text, status, color, icon and source. Nothing else in the project holds a limit.

| Part | Role |
| --- | --- |
| `server/internal/rules/rules.go` | Judges readings in the Go server. The JSON file is embedded |
| `worker/src/rules.ts` | Judges readings in the Worker. It imports the same file, so there is no second copy |
| `server/internal/rules/testdata/vectors.json` | 112 readings with the expected status: on each limit, just below, just above, missing, wrong type, impossible, wrong unit, under 18 |
| Console, H5, healthApp | Show what the server sent |

The vectors run in the Go test, the Worker test, the console test, the H5 test and the healthApp test. A change on one side only makes a test fail.

To change a limit: edit the JSON file, raise `rule_version`, update the vectors and this page, then run `npm run bundle` in `worker/`.

## The limits

| Indicator | Within range | Needs attention | Needs prompt assessment |
| --- | --- | --- | --- |
| Blood pressure, mmHg | 90 to below 135 **and** 60 to below 85 | 135–179 or 85–119; below 90 or below 60 | 180 or more, or 120 or more; systolic below 80 * |
| Heart rate at rest, bpm | 60–100 | 41–59 or 101–130 | 40 or less, 131 or more |
| SpO2, % | 95–100 | above 92 and below 95 | 92 or less |
| Temperature, °C | 35.7–37.4 | 35.0–35.6 or 37.5–39.4 | below 35.0, above 39.4 |

\* Research choice. No source was found for this limit. It was already in the old console and is kept because removing it would make the system less careful. Everything else in the table comes from a source below.

For blood pressure the more serious of the two numbers decides.

## Other results

| Status | When |
| --- | --- |
| Not rated | The person's recorded age is under 18, the reading has another unit (for example kPa), or the temperature comes from the ring. No range is shown |
| Invalid data | One of the two blood pressure numbers is missing, a value is not a number, or a value is not possible |
| No data | No value at all |
| *(no status)* | Types without a reference range: steps, sleep, HRV, stress |

A value is "not possible" outside these limits (**research choice**, meant only to catch faults): systolic 30–300, diastolic 10–200 and lower than systolic, heart rate 20–300, SpO2 1–100, temperature 25–45.

**Older than 24 hours** is a separate mark (`out_of_date`). An old reading keeps its status. The 24 hours are a **research choice**.

## Sources

"Opened" means the text was read on 2026-12-29 for this page. Sources that could not be opened are named as such.

### Blood pressure

| Source | What it says | Opened |
| --- | --- | --- |
| Philippine guideline 2020, executive summary. J Clin Hypertens 2021. [PMC8678709](https://pmc.ncbi.nlm.nih.gov/articles/PMC8678709/) | Hypertension is an **office** reading of 140/90 or more, on two separate days. Home measurement is an accepted way to confirm. It gives no home limit. From age 80 the limit for **starting treatment** is 150/90 | Yes, through Europe PMC |
| Comparison of guidelines, HOPE Asia Network 2021. [PMC8029511](https://pmc.ncbi.nlm.nih.gov/articles/PMC8029511/) | Table 2: the **home** limit is 135/85 in ESC/ESH, ISH and Asian guidelines and 130/80 in ACC/AHA. Home readings are about 5 mmHg lower than office readings | Yes, through Europe PMC |
| Spanish Society of Cardiology on the 2024 ESC guideline. [Rev Esp Cardiol](https://www.revespcardiol.org/en-comments-on-2024-esc-guidelines-articulo-S1885585725000477) | Reports the ESC table: home 135/85, office 140/90 | Yes |
| NHS, [High blood pressure](https://www.nhs.uk/conditions/high-blood-pressure/) | 135/85 at home, 140/90 by a professional | Yes |
| American Heart Association, [Low blood pressure](https://www.heart.org/en/health-topics/high-blood-pressure/the-facts-about-high-blood-pressure/low-blood-pressure-when-blood-pressure-is-too-low) | Low is below 90/60. Usually harmless without symptoms | Yes |
| Philippine guideline 2024 on acute severe blood pressure elevation. [PMC12856959](https://pmc.ncbi.nlm.nih.gov/articles/PMC12856959/) | 180 or more, or 120 or more, without organ damage is "acute severe hypertension". Ask about symptoms | Yes, through Europe PMC |
| American Heart Association, [Blood pressure readings](https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings) and [Monitoring at home](https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings/monitoring-your-blood-pressure-at-home) | Above 180 or 120: wait a minute, measure again, then contact a professional. With symptoms, call the emergency number. One high reading is not a cause for alarm | Yes |
| ISH 2020 guideline (doi 10.1161/HYPERTENSIONAHA.120.15026), ESC 2024 guideline (doi 10.1093/eurheartj/ehae178), 2025 AHA/ACC guideline | Cited through the sources above | **Not opened** |

**Diastolic below 80.** The American classification calls blood pressure "normal" when it is below 120 **and** below 80, measured by a professional. That is a class for diagnosis, not the home limit used here. This project marks a diastolic value from 85, the home limit of ESC, ISH and the Asian guidelines, and below 60. A value from 80 to 84 is therefore "within range" here, although the American classification would not call it normal. A doctor has to confirm this choice.

**Home limits are used, not office limits**, because the readings are taken at the bedside without a professional. ACC/AHA uses the lower limit 130/80. This project uses 135/85, as the ESC, ISH and the Asian guidelines do.

### Heart rate

| Source | What it says | Opened |
| --- | --- | --- |
| American Heart Association, [All about heart rate](https://www.heart.org/en/health-topics/high-blood-pressure/the-facts-about-high-blood-pressure/all-about-heart-rate-pulse) and [Target heart rates](https://www.heart.org/en/healthy-living/fitness/fitness-basics/target-heart-rates) | 60 to 100 at rest for adults. Below 60 can be normal, for example in athletes, during sleep or with a beta blocker. No age limits for resting rate | Yes |
| Royal College of Physicians, [NEWS2 final report 2017](https://www.rcp.ac.uk/media/a4ibkkbf/news2-final-report_0_0.pdf), Chart 1 | 40 or less and 131 or more score 3, "an extreme variation" that should prompt an urgent review | Yes, as extracted text |

NEWS2 is made for clinical staff and acutely ill patients aged 16 or more. Using its limits for a single home reading is an adaptation.

### Oxygen saturation

| Source | What it says | Opened |
| --- | --- | --- |
| MedlinePlus, [Pulse oximetry](https://medlineplus.gov/lab-tests/pulse-oximetry/) | Normal is 95 to 100. Call a provider at 92 or lower, get help at once at 88 or lower. A device can be wrong by 2 to 4 points | Yes |
| WHO Regional Office for Africa, [Pulse oximetry in home-based COVID-19 care](https://www.afro.who.int/sites/default/files/Covid-19/Techinical%20documents/GUIDELINES%20FOR%20THE%20USE%20OF%20PULSE%20OXIMETRY%20IN%20MONITORING%20COVID-19%20PATIENTS%20IN%20HBIC-%20English.pdf) | 94 or more is normal without danger signs, 90 or less is an emergency. For COVID-19 only | Yes |
| British Thoracic Society oxygen guideline 2017. [PMC5531304](https://pmc.ncbi.nlm.nih.gov/articles/PMC5531304/) | A fall of 3 points or more needs clinical assessment. People at risk of hypercapnic failure have a target of 88–92 | Yes, through Europe PMC |
| FDA, [Pulse oximeters](https://www.fda.gov/medical-devices/products-and-medical-procedures/pulse-oximeters) | Skin color, circulation, nail polish and cold skin change the reading | Yes |
| WHO COVID-19 living guideline 2023 | | **Not opened**: only its landing page could be read |

### Temperature

| Source | What it says | Opened |
| --- | --- | --- |
| Geneva et al., Normal Body Temperature: A Systematic Review, 2019. [PMC6456186](https://pmc.ncbi.nlm.nih.gov/articles/PMC6456186/) | Healthy adults, mean ± 2 SD, **oral**: 35.73–37.41. Axillary: 35.01–36.93. From age 60 on average 0.23 lower. Hardly any difference by sex | Yes, through Europe PMC |
| CDC, [Preventing hypothermia](https://www.cdc.gov/winter-weather/prevention/index.html) | Below 95 °F (35 °C) needs medical care at once | Yes |
| MedlinePlus, [Fever](https://medlineplus.gov/ency/article/003090.htm) and [Body temperature norms](https://medlineplus.gov/ency/article/001982.htm) | Call a provider when a fever stays above 39.4 °C. General norm 36.1–37.2 °C | Yes |

The review was preferred to the 36.1–37.2 norm because more than half of its oral readings are from people aged 60 or more, and the narrower norm would mark many healthy older adults.

**Ring temperature is not rated (since 1.1.0).** The ring measures at the finger, and the range above is for the mouth. How the ring turns its sensor value into degrees is not documented by the maker. So the system shows the number, calls it skin temperature, gives no range and no status, and advises a thermometer. At the moment the ring is the only device that sends a temperature, so the oral range is not used until a thermometer is added.

The project sets no limit of its own for skin temperature. No source with a usable limit was found, and a doctor would have to approve one.

## Age and sex

The old console used 150 systolic and 90 bpm from age 65. **Both were removed.** No source supports them as a reference range:

- The Philippine 150/90 starts at age 80 and is a limit for starting treatment, not a definition of normal.
- The home limit 135/85 has no age groups in the sources above.
- The American Heart Association gives one resting range for adults.
- For temperature a small age difference is known, but no source gives a separate range by age that could be used here.

Sex changes no limit. Under 18 the adult ranges do not apply, so the reading is "Not rated". An unknown age is treated as adult.

## What changed

| | Old console | Old app and H5 | Now |
| --- | --- | --- | --- |
| Blood pressure | 90–139 / below 90; from age 65 up to 149. Critical 180, 120, below 80 | 90–140 / 60–90 | 90–134 / 60–84. Prompt 180, 120, below 80 |
| Heart rate | 50–100; from age 65 up to 90. Critical below 40, above 150 | 50–100 | 60–100. Prompt 40 or less, 131 or more |
| SpO2 | 95 or more. Critical below 90 | 95 or more | 95–100. Prompt 92 or less |
| Temperature | 35.6–37.7. Critical 35 or less, 39.5 or more | 36–37.5 | 35.7–37.4. Prompt below 35, above 39.4. From the ring: not rated |

More readings are marked than before, above all heart rates from 50 to 59 and blood pressure from 135/85. A person with a slow pulse from training or medicine will often see "Needs attention". That is a point for the medical review.

## Three kinds of range

| Kind | Meaning | In this system |
| --- | --- | --- |
| General reference range | The same for all adults | **Yes, this page** |
| Individual clinical target | What is right for one patient, judged by a doctor | No |
| Doctor-configured target | A target that a doctor enters for one patient | No. See [doctor-advice-design.md](doctor-advice-design.md) for related work |

The pages say that the range is general and is not a personal target.

## Interface

`assessment` has: `indicator`, `unit`, `reference_range`, `status`, `reason` (`age`, `site`, `unit`, `type`, `impossible`, `incomplete` or empty), `severity` (0, 1, 2 or null), `label_key`, `color`, `icon`, `recommendation_key`, `rule_version`, `review_status`, `source`.

| Where | Note |
| --- | --- |
| `GET /api/v1/dashboard/events` | Both servers |
| `GET /api/v1/doctor/patients/{id}/metrics` | Both servers |
| `GET /api/v1/h5/overview` and `/records` | Worker. `/trends` leaves it out, because the chart shows no status |

`out_of_range` stays for released healthApp versions and is true for "needs attention" and "needs prompt assessment". The new healthApp uses it when an older server sends no `assessment`.

The stored event, its canonical JSON, `payload_hash` and all research exports are unchanged. No migration is needed. The console list reads one extra row for each person on the page, and the other routes read one extra row for each query.

## Languages

The status texts exist in all 13 languages of the console and healthApp, and in English and Chinese in H5. The translations were written with software help and **no native speaker or health professional has checked them**.
