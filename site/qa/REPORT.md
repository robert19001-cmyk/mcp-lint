# MCP-Lint — raport testów strony

30 listopada 2026. Testy objęły lokalną kompilację produkcyjną Vite strony głównej, dokumentacji i Evidence. Playground używał silnika z opublikowanej paczki MCP-Lint 1.0.4. Testy wykonano pod macOS w Playwright 1.61.1 na emulowanych viewportach.

## Przeglądarki i responsywność

| Trasa | Chromium 149 | WebKit 26.5 |
| --- | --- | --- |
| `/` | 1920, 1440, 768, 390, 320 px | 390, 320 px |
| `/docs/` | 1920, 1440, 768, 390, 320 px | 390, 320 px |
| `/evidence/` | 1920, 1440, 768, 390, 320 px | 390, 320 px |

Wszystkie 21 kombinacji przeszło. W żadnej nie wystąpił poziomy scroll całej strony, błąd lub ostrzeżenie konsoli, błąd ładowania, żądanie do zewnętrznej domeny ani naruszenie wykryte przez axe-core 4.12.1. Sprawdzono też odnośniki wewnętrzne, identyfikatory sekcji, mapę witryny, `robots.txt` i obraz Open Graph. Playwright zapisał 21 zrzutów viewportów i sześć pełnych zrzutów stron.

## Interakcje

- **Strona główna.** Przejście do Playground, kopiowanie polecenia CLI i pobranie pliku `tools.json` z przykładowym narzędziem.
- **Playground.** Przykład z 2 błędami i 1 ostrzeżeniem, rozwijanie wyjaśnienia klawiaturą, wynik po korekcie, porównanie wyników, własna lista narzędzi i sam JSON Schema przetwarzane w Web Workerze. Testy objęły także błędny JSON, błędną strukturę, limit 100 000 znaków i skrót `Ctrl+Enter`.
- **Recovery Lab.** Trzy scenariusze zwróciły odpowiednio 1, 0 i 2 błędy heurystyki. Każdy pokazał odpowiedź przykładowego serwera i stan wyboru.
- **Docs i Evidence.** Nawigacja ze spisów treści, rozwijanie katalogu reguł i kopiowanie wszystkich ośmiu fragmentów kodu w Docs. Link pomijający nawigację przenosił fokus klawiatury do `main` na każdej trasie.

## Pozostałe kontrole

- TypeScript strony przeszedł sprawdzenie `npm exec -- tsc -p site/tsconfig.json`.
- Kompilacja z `SITE_BASE=/mcp-lint/` działała w Chromium. Sprawdzono nawigację do Docs i Evidence, katalog 32 reguł oraz analizę własnego schematu w Workerze. Żądania ładowały się bez błędów.
- Przy wyłączonym JavaScript wszystkie trzy trasy renderowały treść i właściwe adresy kanoniczne. Strona główna pokazała dwa komunikaty zastępcze dla demonstracji. Przy `prefers-reduced-motion` przejścia miały `transitionDuration: 0s`. Dane JSON-LD wskazywały wersję 1.0.4 i parsowały się poprawnie.
- Polecenie `npx --yes --ignore-scripts mcp-lint@1.0.4 check tools.json` zgłosiło 2 błędy, 1 ostrzeżenie i zakończyło się kodem 1. To ten sam wynik, który pokazuje Playground dla przykładu z błędami.

## Lighthouse

Pomiary laboratoryjne w Lighthouse 13.4.1 na lokalnym podglądzie kompilacji produkcyjnej.

| Trasa | Profil | Wydajność | Dostępność | Dobre praktyki | SEO | LCP |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `/` | Mobile | 99 | 100 | 100 | 100 | 1,7 s |
| `/` | Desktop | 100 | 100 | 100 | 100 | 0,4 s |
| `/docs/` | Mobile | 100 | 100 | 100 | 100 | 1,5 s |
| `/docs/` | Desktop | 100 | 100 | 100 | 100 | 0,4 s |
| `/evidence/` | Mobile | 100 | 100 | 100 | 100 | 1,5 s |
| `/evidence/` | Desktop | 100 | 100 | 100 | 100 | 0,4 s |

TBT wyniósł 0 ms we wszystkich pomiarach. CLS wyniósł 0,003 na mobilnej stronie głównej i 0 w pozostałych pomiarach.

## Odtworzenie

Uruchom kompilację i podgląd z katalogu repozytorium.

```sh
npm ci
npm run site:build
./node_modules/.bin/vite preview --config site/vite.config.ts --host 127.0.0.1 --port 4732 --strictPort
```

Po uruchomieniu podglądu wykonaj w drugim terminalu. Skrypt korzysta z lokalnego lub globalnego Playwrighta z Chromium i WebKit, lokalnego axe-core lub wersji dołączonej do globalnego Lighthouse oraz polecenia `lighthouse` z Chrome.

```sh
node site/qa/site.mjs http://127.0.0.1:4732/ ../mcp-lint-website-artifacts browser
node site/qa/site.mjs http://127.0.0.1:4732/ ../mcp-lint-website-artifacts lighthouse
```

Artefakty powstają w katalogu wskazanym w drugim argumencie. `browser.json` zawiera wyniki dla każdego viewportu, `screenshots/` pliki PNG, a `lighthouse/` sześć raportów JSON i ich podsumowanie `scores.json`.
