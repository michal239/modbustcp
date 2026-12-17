# Collector Modbus TCP → TimescaleDB

Program cyklicznie odczytuje rejestry przekształtników DC-DC przez Modbus TCP i zapisuje je do TimescaleDB. Dane są widoczne w Grafanie i w panelu HMI. Każde urządzenie jest odpytywane we własnej gorutynie, przez własne połączenie.

Gdy połączenie z urządzeniem zostanie zerwane (błąd sieci, uszkodzona ramka albo 3 timeouty z rzędu), collector zamyka je i co 2 s próbuje połączyć się ponownie. W tym czasie panel pokazuje brak połączenia, a w logu zdarzeń pojawia się alarm.

## Konfiguracja

Ścieżkę do pliku konfiguracyjnego podaje zmienna środowiskowa `CONFIG`.

```yaml
host: 10.0.10.21:502          # adres urządzenia (port domyślnie 502)
device: ModbusTCP             # nazwa urządzenia w bazie
# albo kilka urządzeń ze wspólną mapą rejestrów (zamiast host/device):
# devices:
#   - { name: dab-01, host: 10.0.10.21:502 }
#   - { name: dab-02, host: 10.0.10.22:502, unit_id: 1 }
polling_interval_ms: 500      # interwał odczytu w ms
db_url: postgres://postgres:postgres@localhost:5432/app?sslmode=disable
http_listen: ":8080"          # adres panelu HMI (domyślnie :8080)

registers:
  - { name: rUHV,    address: 0, type: float32, every: 1, unit: V, description: "Napięcie obwodu pośredniczącego DC" }
  - { name: rUHVmax, kind: holding, address: 0, type: float32, every: 8, min: 0, max: 800, unit: V }
  # ...
```

Pola rejestru:

- `name`: nazwa rejestru w bazie;
- `kind`: `input` (3xxxx, domyślnie) lub `holding` (4xxxx);
- `address`: offset bez prefiksu, np. `30036` → `36`, `40012` → `12`;
- `type`: `float32` lub `uint32`;
- `every`: zapisuj co N-ty odczyt (domyślnie 1);
- `unit`, `description`: opcjonalne;
- `min`, `max`: opcjonalny dozwolony zakres zapisu, tylko dla rejestrów `holding`;
- `group`, `label`, `overview`: opcjonalne, dla panelu (sekcja w panelu serwisowym i eksporcie CSV, krótka nazwa, pokazanie na ekranie Przegląd).

Zakresy `min`/`max` w dołączonym `config.yaml` są wartościami zastępczymi. Przed użyciem na prawdziwym urządzeniu trzeba je zweryfikować z dokumentacją przekształtnika.

Sekcja `hmi` (opcjonalna) opisuje, jak panel interpretuje rejestry:

```yaml
hmi:
  title: Stanowisko laboratoryjne
  grafana_url: http://localhost:3000/d/converter-readings/?var-device={device}  # link z ekranów urządzenia
  grafana_all_url: http://localhost:3000/d/converters-all/                      # link z widoku głównego
  temp_warn: 45                          # podświetlanie temperatur (°C)
  status:                                # tryb pracy: wartość rejestru → nazwa, kolor, rola
    register: uStatus
    states:
      - { value: 4, key: work,  label: work,  color: "#1E7F4F", role: run }    # run: przepływ mocy, "W pracy"
      - { value: 7, key: error, label: error, color: "#B3261E", role: fault }  # fault: pasek alarmu
  alarms:                                # nazwane bity rejestru alarmów → zdarzenia w logu
    register: uAlarms
    bits: [{ bit: 2, name: Overcurrent_ILV }]
  commands:                              # przyciski rozkazów: zapis wartości do rejestru holding
    - { key: run, label: Start, sub: Uruchom, register: uConvertOnOff, value: 1 }   # from: [idle] ogranicza do stanów
```

Nazwy bitów `uAlarms` trzeba wziąć z dokumentacji przekształtnika. Bez nich panel pokazuje surową wartość rejestru.

## Panel HMI

Collector udostępnia panel pod adresem z `http_listen`, domyślnie <http://localhost:8080>. Serwer startuje po połączeniu z bazą i wykonaniu migracji, a program otwiera wtedy stronę w domyślnej przeglądarce. W Dockerze otwarcie przeglądarki się nie uda: w logu pojawi się tylko informacja, a stronę trzeba otworzyć ręcznie.

Ekrany:

- **Widok główny**: wszystkie przekształtniki, stan połączenia, moc, sprawność, temperatura, alarmy i edytowalny opis urządzenia.
- **Przegląd**: stan pracy, alarmy, przyciski rozkazów, schemat DAB z bieżącymi pomiarami, nastawy i ostatnie zdarzenia. Pasek alarmu na dole pokazuje aktywny alarm.
- **Panel serwisowy**: zmiana rejestrów holding. Zmienione pola są podświetlone, a wartości sprawdzane pod kątem typu i zakresu `min`/`max` (separator dziesiętny: przecinek lub kropka). **Przejrzyj i zapisz** ponownie odczytuje urządzenie i pokazuje zmiany do potwierdzenia, z zaznaczeniem wartości zmienionych na urządzeniu od wczytania. Po zapisie collector od razu odczytuje rejestry, a strona pokazuje, czy urządzenie zwraca wysłane wartości.
- **Log zdarzeń**: alarmy (utrata połączenia, nazwane bity rejestru alarmów), zmiany nastaw, rozkazy i komunikaty collectora. Alarmy potwierdza się przyciskiem **Potwierdź**.
- **Eksport CSV**: dane z bazy dla wybranego zakresu dat, urządzeń i rejestrów. Jeden wiersz na odczyt i urządzenie, separator `;`.

Zapis i odczyt rejestrów holding przechodzą przez pętlę odpytującą danego urządzenia (kanał), więc nie przeplatają się z cyklicznym odczytem na tym samym połączeniu Modbus. Serwer powtarza walidację niezależnie od strony. Wartość spoza zakresu lub nieznany rejestr kończy się błędem i nic nie jest zapisywane.

API:

```sh
curl localhost:8080/api/meta                                                          # rejestry, stany, rozkazy
curl localhost:8080/api/state                                                         # ostatnie odczyty i alarmy wszystkich urządzeń
curl localhost:8080/api/devices/dab-01/holding                                        # odczyt rejestrów holding
curl -X POST -d '{"values":{"rKp_U":2.5}}' localhost:8080/api/devices/dab-01/holding  # zapis
curl -X POST -d '{"command":"run"}' localhost:8080/api/devices/dab-01/command         # rozkaz z hmi.commands
curl localhost:8080/api/devices/dab-01/events?filter=unacked                          # log zdarzeń (all, active, unacked)
curl -X POST -d '{"ids":[]}' localhost:8080/api/devices/dab-01/events/ack             # potwierdź wszystkie alarmy
curl -X PUT -d '{"description":"Stanowisko A"}' localhost:8080/api/devices/dab-01/description
curl 'localhost:8080/api/export.csv?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z&device=dab-01&register=rUHV'
```

Panel nie ma autoryzacji: każdy, kto ma dostęp do portu, może zmieniać nastawy i wysyłać rozkazy. Aby ograniczyć dostęp do lokalnej maszyny, ustaw `http_listen: "127.0.0.1:8080"` (przy uruchomieniu natywnym).

## Grafana

Dashboardy są w `grafana/dashboards` (folder „Przekształtnik”) i są połączone linkami u góry każdego z nich:

- **Przekształtnik · szczegóły** (`converter-readings`): jeden przekształtnik. Bieżące wartości, stan pracy, status błędów i wersja oprogramowania, przebiegi zgrupowane (napięcia, prądy, moce, temperatury) i każdego parametru osobno, wartości obliczone (sprawność, straty mocy, bilans energii), własna formuła i nastawy.
- **Przekształtnik · stan w chwili** (`converter-snapshot`): wszystkie rejestry do odczytu i zapisu oraz stan, błędy i wersja w wybranej chwili. Chwilę wpisuje się w polu „Chwila” (czas polski) albo wybiera kliknięciem punktu na wykresie: **Stan przekształtnika w tej chwili**.
- **Przekształtnik · wyszukiwanie po wartości** (`converter-search`): odczyty i okresy, w których rejestr spełniał warunek, np. `rTmos1 > 45`. Kliknięcie czasu otwiera stan w tej chwili.
- **Wszystkie przekształtniki** (`converters-all`): porównanie napięć, prądów, mocy, sprawności, temperatur elementów i kątów modulacji, bilans energii i podział mocy między przekształtniki.

Wartości obliczone i formuły korzystają z widoku `readings_wide`: jeden wiersz na odczyt i urządzenie, jedna kolumna na rejestr (nazwy bez rozróżniania wielkości liter). Formułę wpisuje się w polu „Własna formuła”, np. `rPLV - rPHV`, `100 * rPLV / nullif(rPHV, 0)`, `rTmos1 - rTter1`. Stałą formułę można dodać, kopiując panel „Własna formuła” i zmieniając wyrażenie w zapytaniu. Po dodaniu rejestru do `config.yaml` trzeba go też dopisać do widoku (nowa migracja).

Opisy rejestrów (`register_info`) i listę urządzeń (`device_info`) collector zapisuje do bazy przy starcie. Mapowanie stanów `uStatus` na nazwy i kolory jest w dashboardach powielone z `hmi.status`, więc przy zmianie trzeba je zaktualizować w obu miejscach.

Grafana łączy się z bazą jako użytkownik `grafana` tylko do odczytu (tworzy go migracja), bo pola tekstowe dashboardów trafiają do zapytań SQL.

## Uruchomienie w Dockerze

W `config.yaml` adres bazy to `timescaledb:5432`:

```yaml
db_url: postgres://postgres:postgres@timescaledb:5432/app?sslmode=disable
```

Uruchomienie:

```sh
docker compose up
```

Grafana działa pod adresem <http://localhost:3000> (login `admin` / `admin`), a panel HMI pod <http://localhost:8080>.

Przydatne komendy:

```sh
docker compose logs -f collector           # logi
docker compose restart collector           # restart po zmianie kodu lub config.yaml
docker compose up -d --build collector     # przebudowanie obrazu po zmianie zależności (go.mod)
docker compose down                        # zatrzymanie
```

## Uruchomienie natywne

1. Uruchom program z katalogu `dist/`:

   ```sh
   # Linux
   CONFIG=config.yaml ./dist/collector-linux-amd64

   # macOS
   CONFIG=config.yaml ./dist/collector-darwin-arm64
   ```

   ```powershell
   # Windows (PowerShell)
   $env:CONFIG = "config.yaml"
   .\dist\collector-windows-amd64.exe
   ```

## Kompilacja

Wymagany jest Go 1.25+ oraz [Task](https://taskfile.dev) (`go install github.com/go-task/task/v3/cmd/task@latest`).

```sh
task build            # linux/amd64, windows/amd64, darwin/arm64 → dist/
task build:linux      # tylko jedna platforma (też build:windows, build:darwin)
task clean            # usunięcie dist/
```

Bez Taska:

```sh
CONFIG=config.yaml go run .
```
