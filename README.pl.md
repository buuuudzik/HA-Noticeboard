# Noticeboard dla Home Assistanta

[English](README.md)

Wspólna tablica na dyżury, grafiki, ogłoszenia i nadchodzące terminy.

[![Dodaj Noticeboard do Home Assistanta](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Noticeboard)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

## Zrzut z telefonu

![Polska wersja tablicy z podglądem grafiku PDF i przyciskami dodawania plików lub zdjęć](screenshots/pl/mobile.png)

Więcej zrzutów jest w [angielskim README](README.md#screenshots).

## Instalacja i pierwsze użycie

1. Dodaj repozytorium powyższym przyciskiem w Home Assistant OS z Supervisorem. Zainstaluj i uruchom **Noticeboard**, a potem otwórz panel dodatku.
2. Noticeboard automatycznie używa polskiego, angielskiego lub niemieckiego z Home Assistanta. Jeśli język jest niedostępny albo nieobsługiwany, używa angielskiego. W **Ustawieniach** możesz wybrać język ręcznie.
3. Na **Tablicy** wybierz **Dodaj miejsce**, podaj nazwę, kolumnę i pozycję. Wpisz notatkę, przeciągnij plik, wybierz go z telefonu lub użyj **Aparatu**.
4. W edycji miejsca wybierz **Strona po stronie** albo **Ciągłe przewijanie**. W trybie przewijania **Zapisz pozycję przewijania** zapamiętuje miejsce odczytu. Przy kilku PDF-ach wybierz plik w podglądzie i kliknij **Ustaw jako bieżący**. Przy pojedynczym PDF-ie przejdź do właściwej strony i wybierz **Zapisz jako stronę startową**.
5. Na zdjęciu lub stronie dokumentu wybierz **Zaznacz**, narysuj kreskę palcem lub myszą i zapisz. Możesz też pobrać oznaczoną stronę jako PNG. Oryginał jest nadal dostępny do pobrania.
6. Notatkę otwórz w trybie **Podgląd notatki** albo przejdź do **Napisz notatkę**, żeby ją zmienić. Wyjście z niezapisanymi zmianami wymaga potwierdzenia. Z menu karty oznacz treść jako nieaktualną albo ją wyczyść. Miejsce i ostatni format zostaną zapamiętane. Kolejny plik może mieć inny obsługiwany format.

## Co ma się pojawić w „Teraz”

W edycji miejsca rozwiń **Pokazuj w zakładce Teraz**. Możesz wybrać na przykład czwartki albo niedziele, zakres dni miesiąca, daty w roku i opcjonalne godziny. Nocny przedział od 22:00 do 06:00 należy do dnia, w którym się zaczyna. Puste i nieaktualne miejsca pozostają na tablicy poza widokiem **Teraz**.

## Terminy

W zakładce **Terminy** możesz dodać zadanie jednorazowe lub miesięczne. Dla „Wydrukuj sprawozdanie” wybierz dzień rozpoczęcia **30** i dzień terminu **6**. Zadanie pojawi się 30. dnia miesiąca. Termin przypada 6. dnia następnego miesiąca. Po terminie zadanie zostanie na tablicy jako zaległe, aż je odhaczysz. W krótszym miesiącu aplikacja użyje jego ostatniego dnia.

Jedno miejsce może mieć do 12 PDF-ów albo pojedyncze zdjęcie, plik Word, Excel lub TXT w UTF-8. PDF-y, Word, Excel i TXT wyświetlają się jako obrazy kolejnych stron. Limit to 40 MB na plik. Dane są przechowywane lokalnie przez dodatek. Użytkownicy z dostępem do panelu mogą edytować tablicę. Zobacz też **Instrukcję** w aplikacji.

W ustawieniach elementu jest pole **Automatyczne podświetlanie tekstu w PDF**. Wpisz po jednej frazie w wierszu. Frazy wspólne dla wszystkich PDF-ów wpisz w **Ustawienia → Globalne podświetlanie tekstu w PDF**. Pasujące fragmenty pojawią się w podglądzie PDF-ów tego elementu, także na pełnym ekranie i w trybie przewijania. Skany wymagają warstwy tekstowej.

W podglądzie dokumentu dotknij ikony pełnego ekranu w prawym górnym rogu. Zbliż lub rozsuń dwa palce, by zmienić powiększenie, a jednym palcem przesuń stronę. **Poprzednie zaznaczenie** i **Następne zaznaczenie** przenoszą do zapisanych zaznaczeń, również na innych stronach i w kolejnych plikach. W sekcji **Kolejność plików** możesz przesuwać dokumenty w górę lub w dół. Przyciski **−** i **+** przechodzą kolejno przez wszystkie strony w ustalonej kolejności.

W podglądzie PDF lub zdjęcia otwórz **Edytuj → Edycja zasłon**, a następnie **Zasłoń od góry** lub **Zasłoń od dołu**. Przeciągnij uchwyty, aby ustawić widoczny obszar. Po dosunięciu jednej linii do drugiej przesuwana linia popycha drugą, zostawiając co najmniej 5% wysokości strony pomiędzy nimi. Noticeboard zapisuje położenie dla każdej strony po puszczeniu uchwytu. Do terminu możesz dodać godzinę i przewidywany czas wykonania. Tablica i lista terminów pokazują pozostały czas oraz komunikat, gdy trzeba zacząć.
