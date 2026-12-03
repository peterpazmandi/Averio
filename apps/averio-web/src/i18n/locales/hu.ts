export const hu = {
    inbox: {
        preferences: {
            trigger: 'Eml�keztet�k',
            title: 'E-mailes eml�keztet�k',
            help: 'Az e-mailes �rtes�t�s opcion�lis, alapb�l ki van kapcsolva. Ha van olvasatlan teend�d, budapesti id� szerint reggel 9-kor egy �ltal�nos �sszefoglal�t kapsz p�nz�gyi adatok n�lk�l. Az alkalmaz�son bel�li �rtes�t�sek tov�bbra is m�k�dnek.',
            emailEnabled: 'K�rek e-mailes eml�keztet�ket',
            reimbursements: 'K�lts�gt�r�t�si ig�nyek',
            recurring: 'Ism�tl�d� tranzakci�k',
              pushCategoriesTitle: 'Web Push kateg�ri�k',
              pushCategoriesHelp: 'V�laszd ki, milyen �rtes�t�seket jelen�thet meg ez az eszk�z. Az e-mailes be�ll�t�sok k�l�n maradnak.',
              pushReminders: 'Ism�tl�d� tranzakci�k �s k�lts�gt�r�t�sek eml�keztet�i',
              pushHouseholdActivity: 'H�ztart�si tranzakci�k �s �tvezet�sek',
              pushTitle: 'Ezen az eszk�z�n',
              pushEnable: 'Bekapcsol�s ezen az eszk�z�n',
              pushDisable: 'Kikapcsol�s ezen az eszk�z�n',
              permissionDenied: 'A b�ng�sz� be�ll�t�saiban le van tiltva az Averio �rtes�t�se. Enged�lyezd ott, majd pr�b�ld �jra.',
              iosInstall: 'iPhone-on vagy iPaden nyisd meg az Averi�t Safariban, koppints a Megoszt�s, majd a Hozz�ad�s a F�k�perny�h�z lehet�s�gre. Ezut�n az �j ikonr�l nyisd meg, �s itt enged�lyezd az �rtes�t�seket.',
              pushState: {
                  checking: 'Az eszk�z ellen�rz�se', unsupported: 'Ez a b�ng�sz� vagy kapcsolat nem t�mogatja a Web Push �rtes�t�seket.',
                  'not-configured': 'Ebben a k�rnyezetben m�g nincs be�ll�tva a Web Push �rtes�t�s.',
                  'install-required': 'A Web Push haszn�lat�hoz add az Averi�t a F�k�perny�h�z, majd onnan nyisd meg.',
                  denied: 'Az �rtes�t�sek enged�lyez�se le van tiltva a b�ng�sz� be�ll�t�saiban.', off: 'A Web Push ki van kapcsolva ezen az eszk�z�n.',
                  on: 'A Web Push be van kapcsolva ezen az eszk�z�n.', busy: 'Az eszk�z friss�t�se', error: 'Nem siker�lt m�dos�tani a Web Push be�ll�t�s�t ezen az eszk�z�n.',
              },
            saved: 'Be�ll�t�sok mentve.',
            saveError: 'Nem siker�lt menteni a be�ll�t�sokat.',
        },
        title: '�rtes�t�sek', bell: '�rtes�t�sek, {{count}} olvasatlan', error: 'Nem siker�lt bet�lteni az �rtes�t�seket.',
        empty: 'Minden rendben', emptyHelp: 'Itt l�tod majd a figyelmedet ig�nyl� teend�ket.',
        readAll: '�sszes megjel�l�se olvasottk�nt', markRead: 'Megjel�l�s olvasottk�nt', dismiss: 'Elt�ntet�s', review: 'Megn�zem',
        unread: 'Olvasatlan', generic: 'Egy teend� v�r r�d',
        focused: 'Az �rtes�t�sedhez tartoz� t�tel', showAll: '�sszes megjelen�t�se',
        unavailable: 'Ez a t�tel m�r nem �rhet� el sz�modra.',
        types: {
            ReimbursementSubmissionDue: 'Add be a k�lts�gt�r�t�si ig�nyedet',
            ReimbursementPaymentOverdue: 'N�zz r� a k�s� k�lts�gt�r�t�sre',
            RecurringConfirmationDue: 'N�zd �t az ism�tl�d� tranzakci�t',
            RecurringNeedsReview: 'Jav�tsd az ism�tl�d� szab�lyt',
            HouseholdTransactionCreated: 'Valaki h�ztart�si tranzakci�t r�gz�tett',
            HouseholdTransactionUpdated: 'Valaki m�dos�tott egy h�ztart�si tranzakci�t',
            HouseholdTransferCreated: 'Valaki l�trehozott egy sz�modra l�that� �tvezet�st',
            HouseholdTransferUpdated: 'Valaki m�dos�tott egy sz�modra l�that� �tvezet�st',
        },
    },
    common: {
        infoAbout: "Tudnival�k: {{subject}}",
        appName: 'Averio',
        requestFailed: 'A k�r�s sikertelen',
        reference: 'Hivatkoz�s: {{reference}}',
        unexpectedError: 'Valami hiba t�rt�nt',
        actions: {
            continue: 'Folytat�s',
            back: 'Vissza',
            next: 'Tov�bb',
            save: 'Ment�s',
            saving: 'Ment�s...',
            cancel: 'M�gse',
            close: 'Bez�r�s',
            done: 'K�sz',
            edit: 'Szerkeszt�s',
            delete: 'T�rl�s',
            remove: 'Elt�vol�t�s',
            retry: 'Pr�b�ld �jra',
            confirm: 'Meger�s�t�s',
            skip: 'Kihagy�s egyel�re',
            signOut: 'Kijelentkez�s',
            signingOut: 'Kijelentkez�s...',
        },

        status: {
            loading: 'Bet�lt�s...',
            saving: 'Ment�s...',
            success: 'Sikeres',
            error: 'Valami hiba t�rt�nt',
        },

        yes: 'Igen',
        no: 'Nem',
        optional: 'Opcion�lis',
        required: 'K�telez�',

        language: {
            label: 'Nyelv',
            english: 'Angol',
            german: 'N�met',
            hungarian: 'Magyar',
        },

        theme: {
            label: 'Megjelen�s',
            light: 'Vil�gos',
            dark: 'S�t�t',
            system: 'Rendszer',
            switchToLight: 'V�lt�s vil�gos m�dra',
            switchToDark: 'V�lt�s s�t�t m�dra',
        },
    },
    app: {
        navigation: {
            label: 'F� navig�ci�',
            dashboard: '�ttekint�s',
            accounts: 'Sz�ml�k',
        },

        dashboard: {
            title: '�ttekint�s',
            description: 'A h�ztart�sod p�nz�gyei egy helyen.',
            viewAccounts: 'Sz�ml�k megtekint�se',
        },

        accounts: {
            title: 'Sz�ml�k',
            description: 'K�z�s �s szem�lyes sz�ml�id.',
            empty: 'Nincsenek akt�v sz�ml�id.',
            recordedBalance: 'R�gz�tett egyenleg',
        },
    },
    preferences: {
        title: 'Nyelv �s megjelen�s',
        language: {
            label: 'Nyelv',
        },

        theme: {
            light: 'Vil�gos',
            dark: 'S�t�t',
        },
    },

    authShell: {
        backToHome: 'Vissza az Averi�hoz',
        eyebrow:
            '�tl�that�bb h�ztart�si p�nz�gyek',

        title:
            'Egy hely a p�nz�gyekhez, amelyeket egy�tt kezeltek.',

        description:
            'Az Averio seg�t �tl�that�an kezelni a sz�ml�kat, tranzakci�kat, c�lokat �s a h�ztart�s p�nz�gyeit �gy, hogy k�zben a szem�lyes p�nz�gyeid is elk�l�n�thet�k maradnak.',

        footer:
            'A te p�nz�gyeid. A te h�ztart�sod. A te d�nt�sed.',
    },

    password: {
        mismatch:
            'A k�t jelsz� nem egyezik.',

        strengthLabel: 'Jelsz� er�ss�ge',

        strength: {
            empty:
                'Nincs jelsz�',

            weak:
                'Gyenge',

            fair:
                'Elfogadhat�',

            strong:
                'Er�s',

            veryStrong:
                'Nagyon er�s',
        },
        requirements: 'Haszn�lj legal�bb {{min}} karaktert, bet�k, sz�mok �s szimb�lumok kever�k�vel.',
        show: 'Jelsz� megjelen�t�se',
        hide: 'Jelsz� elrejt�se',

        validation: {
            minimumLength: 'A jelsz�nak legal�bb {{min}} karakter hossz�nak kell lennie.',
            confirmRequired: 'Er�s�tsd meg a jelszavad.',
            rejected: 'V�lassz er�sebb jelsz�t.',
        },
    },

    auth: {
        email:
            'E-mail-c�m',

        password:
            'Jelsz�',

        confirmPassword:
            'Jelsz� meger�s�t�se',

        login: {
            eyebrow:
                '�dv �jra',

            title:
                '�dv �jra',

            description:
                'Jelentkezz be, hogy tov�bb kezeld a h�ztart�sod p�nz�gyeit.',

            rememberMe:
                'Maradjak bejelentkezve',

            forgotPassword:
                'Elfelejtetted a jelszavad?',

            submit:
                'Bejelentkez�s',

            submitting:
                'Bejelentkez�s...',

            noAccount:
                'M�g nincs fi�kod?',

            createAccount:
                'Fi�k l�trehoz�sa',

            invalidCredentials:
                'Az e-mail-c�m vagy a jelsz� nem megfelel�.',

            emailNotVerified:
                'Az e-mail-c�med m�g nincs meger�s�tve.',

            success:
                '�dv �jra.',
        },

        register: {
            eyebrow:
                'Kezdj�k el',

            title:
                'Hozd l�tre az Averio-fi�kodat',

            description:
                'Hozd l�tre a fi�kodat, �s kezdd el �tl�that�bban kezelni a h�ztart�sod p�nz�gyeit.',

            passwordHint:
                'V�lassz biztons�gos jelsz�t, amelyet m�shol nem haszn�lsz.',

            submit:
                'Fi�k l�trehoz�sa',

            submitting:
                'Fi�k l�trehoz�sa...',

            hasAccount:
                'M�r van fi�kod?',

            signIn:
                'Bejelentkez�s',

            successTitle:
                'A fi�kod elk�sz�lt',

            sentTitle:
                'Ellen�rizd a postal�d�dat',

            sentDescription:
                'Ha l�tezik fi�k ezzel az e-mail-c�mmel, k�ldt�nk egy linket a jelsz� vissza�ll�t�s�hoz.',

            termsPrefix:
                'A fi�k l�trehoz�s�val elfogadod az Averio',

            terms:
                'Felhaszn�l�si felt�teleit',

            privacy:
                'Adatv�delmi szab�lyzat�t',

            termsJoin:
                '�s',
        },

        forgot: {
            eyebrow:
                'Jelsz�-vissza�ll�t�s',

            title:
                'Elfelejtetted a jelszavad?',

            description:
                'Add meg az e-mail-c�medet, �s k�ld�nk egy linket, amellyel �j jelsz�t �ll�thatsz be.',

            submit:
                'Vissza�ll�t� link k�ld�se',

            submitting:
                'K�ld�s...',

            backToLogin:
                'Vissza a bejelentkez�shez',

            successTitle:
                'Ellen�rizd a postal�d�dat',

            successDescription:
                'Ha l�tezik fi�k ezzel az e-mail-c�mmel, elk�ldt�k a jelsz� vissza�ll�t�s�hoz sz�ks�ges l�p�seket.',
        },

        reset: {
            eyebrow:
                'Jelsz�-vissza�ll�t�s',

            title:
                '�j jelsz� l�trehoz�sa',

            description:
                'Adj meg egy �j jelsz�t az Averio-fi�kodhoz.',

            newPassword:
                '�j jelsz�',

            confirmNewPassword:
                '�j jelsz� meger�s�t�se',

            submit:
                'Jelsz� vissza�ll�t�sa',

            submitting:
                'Jelsz� vissza�ll�t�sa...',

            successTitle:
                'Jelsz� m�dos�tva',

            successDescription:
                'A jelszavadat sikeresen vissza�ll�tottuk. Most m�r bejelentkezhetsz az �j jelszavaddal.',

            backToLogin:
                'Vissza a bejelentkez�shez',

            continueToLogin:
                'Tov�bb a bejelentkez�shez',

            invalidLinkTitle:
                '�rv�nytelen link',

            invalidLinkDescription:
                'Ez a jelsz�-vissza�ll�t� link �rv�nytelen vagy lej�rt. A folytat�shoz k�rj egy �j linket.',

            requestNewLink:
                '�j link k�r�se',

            invalidTitle: '�rv�nytelen link',
            invalidDescription:
                'Ez a jelsz�-vissza�ll�t� link �rv�nytelen vagy lej�rt. A folytat�shoz k�rj egy �j linket.',
            requestAnother: '�j link k�r�se',
        },

        verify: {
            checkEmailTitle:
                'Ellen�rizd a postal�d�dat',

            checkEmailDescription:
                'Meger�s�t� e-mailt k�ldt�nk erre a c�mre: {{email}}. Nyisd meg az e-mailt, �s k�vesd a linket a fi�kod meger�s�t�s�hez.',

            verifying:
                'E-mail-c�m ellen�rz�se...',

            successTitle:
                'E-mail-c�m meger�s�tve',

            successDescription:
                'Az e-mail-c�medet sikeresen meger�s�tett�k. Most m�r folytathatod az Averio haszn�lat�t.',

            failureTitle:
                'A meger�s�t�s sikertelen',

            failureDescription:
                'Ez a meger�s�t� link �rv�nytelen vagy lej�rt.',

            continue:
                'Tov�bb az Averi�hoz',

            backToLogin:
                'Vissza a bejelentkez�shez',
            failedTitle: 'A meger�s�t�s sikertelen',
            failedDescription:
                'Ez a meger�s�t� link �rv�nytelen vagy lej�rt.',
            checkEmailDescriptionWithoutEmail:
                'Elk�ldt�k az ellen�rz� e-mailt. Nyisd meg az e-mailt, �s k�vesd a linket a fi�kod meger�s�t�s�hez.',
        },

        resend: {
            eyebrow:
                'E-mail-c�m meger�s�t�se',

            title:
                'Meger�s�t� e-mail �jrak�ld�se',

            description:
                'Add meg azt az e-mail-c�met, amellyel l�trehoztad az Averio-fi�kodat, �s k�ld�nk egy �j meger�s�t� linket.',

            submit:
                'Meger�s�t� e-mail �jrak�ld�se',

            submitting:
                'K�ld�s...',

            successTitle:
                'Meger�s�t� e-mail elk�ldve',

            successDescription:
                'Ha l�tezik fi�k ezzel az e-mail-c�mmel, �s m�g meger�s�t�sre v�r, elk�ldt�nk egy �j meger�s�t� linket. Ellen�rizd a postal�d�dat.',

            backToLogin:
                'Vissza a bejelentkez�shez',

            link:
                'Meger�s�t� e-mail �jrak�ld�se',
        },

        logout: {
            success:
                'Sikeresen kijelentkezt�l.',
        },

        session: {
            expiredTitle:
                'A munkamenet lej�rt',

            expiredDescription:
                'A munkameneted lej�rt. A folytat�shoz jelentkezz be �jra.',

            unauthorizedTitle:
                'Bejelentkez�s sz�ks�ges',

            unauthorizedDescription:
                'A folytat�shoz jelentkezz be.',
        },
    },

    onboarding: {
        eyebrow: '�dv az Averi�ban',
        title: '�ll�tsd be a h�ztart�sodat',
        description:
            'N�h�ny adat seg�ts�g�vel l�trehozzuk a p�nz�gyi otthonodat, �s szem�lyre szabjuk sz�modra az Averi�t.',
        householdOfOne:
            'A h�ztart�sod veled kezd�dik. K�s�bb megh�vhatsz valakit, amikor k�z�sen szeretn�tek kezelni a p�nz�gyeiteket.',
        displayName: 'A neved',
        householdName: 'H�ztart�s neve',
        country: 'Orsz�g',
        currency: 'Alap�rtelmezett p�nznem',
        continue: 'Folytat�s',
        firstAccountNext:
            'A profilodat �s a h�ztart�sod p�nz�gyi be�ll�t�sait mentett�k. K�vetkez� l�p�s: add hozz� az els� sz�ml�dat.',
        common: {
            title:
                'Tedd szem�lyess� az Averi�t',
            subtitle:
                'N�h�ny gyors l�p�ssel az Averi�t ahhoz igaz�thatjuk, ahogyan a p�nz�gyeidet kezeled.',
            step:
                '{{current}}. l�p�s / {{total}}',

            continue:
                'Folytat�s',

            saving:
                'Ment�s...',

            saved:
                'Mentve',

            skip:
                'Kihagy�s egyel�re',

            finish:
                'Be�ll�t�s befejez�se',
        },

        welcome: {
            eyebrow:
                '�dv az Averi�ban',

            title:
                '�ll�tsuk be a p�nz�gyi otthonodat',

            description:
                'Az Averio a p�nz�gyeidet egy h�ztart�s k�r� szervezi. Ez a h�ztart�s kezdetben �llhat csak bel�led, k�s�bb pedig b�v�theted, ha valakivel k�z�sen szeretn�d kezelni a p�nz�gyeiteket.',

            start:
                'Be�ll�t�s megkezd�se',
        },

        profile: {
            title:
                'Mes�lj egy kicsit magadr�l',

            description:
                'Ezekkel az adatokkal szem�lyre szabhatjuk az Averi�t. K�s�bb b�rmikor m�dos�thatod �ket.',

            fullNameLabel:
                'Teljes n�v',

            fullNamePlaceholder:
                'A neved',

            countryLabel:
                'Orsz�g',

            countryPlaceholder:
                'V�lassz orsz�got',

            genderLabel:
                'Nem',

            genderPlaceholder:
                'V�lassz egy lehet�s�get',

            genderMale:
                'F�rfi',

            genderFemale:
                'N�',

            genderOther:
                'Egy�b',

            genderPreferNotToSay:
                'Nem szeretn�m megadni',
        },

        household: {
            eyebrow:
                'A h�ztart�sod',

            title:
                'Kezdd a h�ztart�soddal',

            description:
                'Minden Averio-fi�k egy h�ztart�shoz tartozik. Kezdetben ez egyszer�en lehet a saj�t, szem�lyes h�ztart�sod.',

            householdOfOneTitle:
                'Kezdd egyed�l',

            householdOfOneDescription:
                'Hozz l�tre egy h�ztart�st csak magadnak. K�s�bb megh�vhatsz valakit vagy csatlakozhatsz m�shoz an�lk�l, hogy �jra kellene �p�tened a p�nz�gyeidet.',

            createTitle:
                'Hozd l�tre a h�ztart�sodat',

            nameLabel:
                'H�ztart�s neve',

            namePlaceholder:
                'pl. Az �n h�ztart�som',

            defaultName:
                'Az �n h�ztart�som',

            helper:
                'A n�v csak arra szolg�l, hogy k�nnyen azonos�thasd a h�ztart�st az Averi�n bel�l.',

            privacyTitle:
                'Te d�nt�d el, mit osztasz meg',

            privacyDescription:
                'Egy k�z�s h�ztart�s nem jelenti automatikusan azt, hogy minden p�nz�gyi sz�ml�dnak vagy tranzakci�dnak k�z�snek kell lennie.',
        },

        firstAccount: {
            eyebrow:
                'Az els� sz�ml�d',

            title:
                'Add hozz� a leggyakrabban haszn�lt sz�ml�dat',

            description:
                'A sz�ml�k jelentik az Averio sz�m�ra a kiindul�pontot annak meg�rt�s�hez, hogy hol tal�lhat� a p�nzed.',

            nameLabel:
                'Sz�mla neve',

            namePlaceholder:
                'pl. F� banksz�mla',

            typeLabel:
                'Sz�mla t�pusa',

            typePlaceholder:
                'V�lassz sz�mlat�pust',

            currencyLabel:
                'P�nznem',

            currencyPlaceholder:
                'V�lassz p�nznemet',

            balanceLabel:
                'Jelenlegi egyenleg',

            balancePlaceholder:
                '0,00',

            balanceHelper:
                'Add meg a sz�ml�n jelenleg rendelkez�sre �ll� �sszeget.',

            skipDescription:
                'Ezt a l�p�st kihagyhatod, �s k�s�bb is l�trehozhatsz sz�ml�t.',
        },

        complete: {
            title:
                'Az Averio haszn�latra k�sz',

            description:
                'A h�ztart�sod be van �ll�tva. Most m�r elkezdhetsz sz�ml�kat, tranzakci�kat �s c�lokat hozz�adni.',

            action:
                'Tov�bb az Averi�hoz',
        },

        resume: {
            title:
                'Folytasd a be�ll�t�st',

            description:
                'Elmentett�k az eddigi l�p�seidet, �gy onnan folytathatod, ahol abbahagytad.',

            action:
                'Be�ll�t�s folytat�sa',
        },

        stepProgress: '{{current}}. l�p�s / {{total}}',
        finishSetup: 'Be�ll�t�s befejez�se',
        setupCompleted: 'A be�ll�t�s befejez�d�tt.',

        steps: {
            profile: 'R�lad',
            household: 'A h�ztart�sod p�nz�gyei',
            firstAccount: 'Az els� sz�ml�d',
        },

        account: {
            name: 'Sz�mla neve',
            type: 'Sz�mla t�pusa',
            checking: 'Banksz�mla',
            savings: 'Megtakar�t�s',
            cash: 'K�szp�nz',
            creditCard: 'Hitelk�rtya',

            sharing: 'Kihez tartozik ez a sz�mla?',
            shared: 'K�z�s h�ztart�si sz�mla',
            personalVisible: 'Saj�t sz�ml�m, a h�ztart�s sz�m�ra l�that�',
            private: 'Priv�t sz�ml�m',

            privateHelp:
                'Ezt a sz�ml�t csak te l�thatod. Nem sz�m�t bele a h�ztart�s �sszes�tett egyenleg�be.',
            visibleHelp:
                'A h�ztart�s tagjai l�thatj�k ezt a sz�ml�t, azok is, akiket k�s�bb h�vsz meg.',
            includeInReports: 'Szerepeljen a h�ztart�s kimutat�saiban',

            currency: 'Sz�mla p�nzneme',
            currencyHelp:
                'Elt�rhet a kimutat�sok p�nznem�t�l. A sz�mla l�trehoz�sa ut�n nem m�dos�that�.',

            balanceKind: 'Hitelk�rtya-egyenleg',
            owed: 'Tartoz�s',
            credit: 'T�lfizet�s',
            balance: 'Egyenleg',
            balanceDate: 'Nap v�gi egyenleg d�tuma',
            balanceHelp:
                'Add meg a kiv�lasztott nap v�gi egyenleget a sz�mla p�nznem�ben.',

            invalidBalance: 'Adj meg �rv�nyes egyenleget.',
            enterPositiveAmount:
                'Null�t vagy pozit�v �sszeget adj meg. V�laszd ki, hogy tartoz�sr�l vagy t�lfizet�sr�l van sz�.',
        },
    },

    navigation: {
        dashboard:
            '�ttekint�s',

        household:
            'H�ztart�s',

        accounts:
            'Sz�ml�k',

        transactions:
            'Tranzakci�k',

        recurringTransactions:
            'Ism�tl�d� tranzakci�k',

        goals:
            'C�lok',

        statistics:
            'Statisztik�k',

        settings:
            'Be�ll�t�sok',

        profile:
            'Profil',
    },

    dashboard: {
        title:
            '�ttekint�s',

        householdOverview:
            'H�ztart�s �ttekint�se',

        currentBalance:
            'Jelenlegi egyenleg',

        monthlyIncome:
            'E havi bev�tel',

        monthlyExpenses:
            'E havi kiad�s',

        latestTransactions:
            'Legut�bbi tranzakci�k',

        spendingByCategory:
            'Kiad�sok kateg�ri�nk�nt',

        viewAllTransactions:
            '�sszes tranzakci� megtekint�se',

        empty: {
            title:
                'Itt kezd�dik a p�nz�gyi �ttekint�sed',

            description:
                'Adj hozz� egy sz�ml�t �s az els� tranzakci�idat az �ttekint�s fel�p�t�s�hez.',
        },
        greeting: 'Szia, {{name}}!',
        recordedBalanceHelp:
            'Ez az �ttekint�s a r�gz�tett egyenlegeket mutatja. A tranzakci�kat m�g nem tartalmazza.',

        householdBalances: 'R�gz�tett h�ztart�si egyenlegek',
        reportingCurrency: 'Kimutat�sok p�nzneme: {{currency}}',
        noConversion:
            'Minden p�nznem k�l�n jelenik meg. Az �sszegeket nem v�ltjuk �t.',
        noReportedAccounts:
            'Nincs a h�ztart�si kimutat�sokban szerepl� akt�v sz�mla.',

        recordedOn: 'R�gz�tett nap v�gi egyenleg: {{date}}',
        recordedBetween: 'Az egyenlegek d�tumai: {{from}}-{{to}}',

        accountsTitle: 'Sz�ml�id',
        manageAccounts: 'Sz�ml�k kezel�se',
        noActiveAccounts: 'Nincsenek akt�v sz�ml�id.',

        privateAccount: 'Priv�t  nem szerepel a h�ztart�si kimutat�sokban',
        includedAccount: 'Szerepel a h�ztart�si kimutat�sokban',
        excludedAccount: 'Nem szerepel a h�ztart�si kimutat�sokban',
    },

    household: {
        title:
            'H�ztart�s',

        description:
            'Kezeld a h�ztart�sod tagjait �s p�nz�gyi strukt�r�j�t.',

        members:
            'Tagok',

        member:
            'Tag',

        owner:
            'Tulajdonos',

        you:
            'Te',

        householdName:
            'H�ztart�s neve',

        createdAt:
            'L�trehozva',

        inviteMember:
            'Tag megh�v�sa',

        leaveHousehold:
            'Kil�p�s a h�ztart�sb�l',

        personalHousehold:
            'Szem�lyes h�ztart�s',

        sharedHousehold:
            'K�z�s h�ztart�s',

        empty: {
            title:
                'A h�ztart�sod veled kezd�dik',

            description:
                'Haszn�lhatod az Averi�t egyed�l, �s k�s�bb megh�vhatsz valakit, amikor k�z�sen szeretn�tek kezelni a p�nz�gyeiteket.',
        },
    },

    accounts: {
        title:
            'Sz�ml�k',

        description:
            'N�zd meg, hol tal�lhat� a h�ztart�s p�nze.',

        addAccount:
            'Sz�mla hozz�ad�sa',

        accountName:
            'Sz�mla neve',

        accountType:
            'Sz�mla t�pusa',

        currency:
            'P�nznem',

        balance:
            'Egyenleg',

        types: {
            checking:
                'Foly�sz�mla',

            savings:
                'Megtakar�t�si sz�mla',

            cash:
                'K�szp�nz',

            credit:
                'Hitelk�rtya',
        },

        empty: {
            title:
                'M�g nincs sz�ml�d',

            description:
                'Add hozz� az els� sz�ml�dat, hogy elkezdhesd k�vetni az egyenlegeket �s tranzakci�kat.',

            action:
                'Sz�mla hozz�ad�sa',
        },
    },

    transactions: {
        title:
            'Tranzakci�k',

        addTransaction:
            'Tranzakci� hozz�ad�sa',

        income:
            'Bev�tel',

        expense:
            'Kiad�s',

        transfer:
            '�tvezet�s',

        date:
            'D�tum',

        account:
            'Sz�mla',

        category:
            'Kateg�ria',

        amount:
            '�sszeg',

        merchant:
            'Keresked�',

        description:
            'Le�r�s',

        recurring:
            'Ism�tl�d�',

        latest:
            'Legut�bbi tranzakci�k',

        empty: {
            title:
                'M�g nincsenek tranzakci�k',

            description:
                'A hozz�adott tranzakci�id itt fognak megjelenni.',
        },
    },

    goals: {
        title:
            'C�lok',

        addGoal:
            'C�l hozz�ad�sa',

        targetAmount:
            'C�l�sszeg',

        currentAmount:
            'Jelenlegi �sszeg',

        targetDate:
            'C�ld�tum',

        empty: {
            title:
                'M�g nincsenek c�lok',

            description:
                'Hozz l�tre egy p�nz�gyi c�lt, �s k�vesd a h�ztart�sod el�rehalad�s�t.',
        },
    },

    statistics: {
        title:
            'Statisztik�k',

        income:
            'Bev�telek',

        expenses:
            'Kiad�sok',

        balance:
            'Egyenleg',

        categories:
            'Kateg�ri�k',

        period:
            'Id�szak',

        thisMonth:
            'Ez a h�nap',

        lastMonth:
            'El�z� h�nap',

        thisYear:
            'Ez az �v',
    },

    validation: {
        required:
            'A mez� kit�lt�se k�telez�.',

        invalidEmail:
            'Adj meg egy �rv�nyes e-mail-c�met.',

        passwordTooShort:
            'A jelsz�nak legal�bb {{min}} karakterb�l kell �llnia.',

        passwordsDoNotMatch:
            'A k�t jelsz� nem egyezik.',

        invalidAmount:
            'Adj meg egy �rv�nyes �sszeget.',

        amountMustBePositive:
            'Az �sszegnek null�n�l nagyobbnak kell lennie.',

        nameTooLong:
            'A n�v legfeljebb {{max}} karakter hossz� lehet.',

        invalidSelection:
            'V�lassz egy �rv�nyes lehet�s�get.',
    },

    errors: {
        genericTitle:
            'Valami hiba t�rt�nt',

        genericDescription:
            'Nem siker�lt v�grehajtani a m�veletet. Pr�b�ld �jra.',

        networkTitle:
            'Kapcsolati probl�ma',

        networkDescription:
            'Nem siker�lt el�rni az Averi�t. Ellen�rizd az internetkapcsolatodat, majd pr�b�ld �jra.',

        unauthorized:
            'Nincs jogosults�god ehhez a m�velethez.',

        forbidden:
            'Nincs hozz�f�r�sed ehhez az er�forr�shoz.',

        notFound:
            'A keresett er�forr�s nem tal�lhat�.',

        conflict:
            'A m�velet �tk�zik az adatok jelenlegi �llapot�val.',

        validation:
            'N�h�ny megadott adatot ellen�rizned kell.',
    },

    notifications: {
        changesSaved:
            'A m�dos�t�sokat elmentett�k.',

        accountCreated:
            'A sz�mla sikeresen l�trej�tt.',

        accountUpdated:
            'A sz�mla sikeresen friss�lt.',

        householdCreated:
            'A h�ztart�s sikeresen l�trej�tt.',

        profileUpdated:
            'A profil sikeresen friss�lt.',

        transactionCreated:
            'A tranzakci� sikeresen hozz�adva.',

        goalCreated:
            'A c�l sikeresen l�trej�tt.',
    },

    accessibility: {
        openMenu:
            'Men� megnyit�sa',

        closeMenu:
            'Men� bez�r�sa',

        showPassword:
            'Jelsz� megjelen�t�se',

        hidePassword:
            'Jelsz� elrejt�se',

        openLanguageSelector:
            'Nyelv m�dos�t�sa',

        openThemeSelector:
            'Megjelen�s m�dos�t�sa',

        logoAlt:
            'Averio',
    },

    notFound: {
        code:
            '404',

        title:
            'Az oldal nem tal�lhat�',

        description:
            'A keresett oldal nem l�tezik, vagy id�k�zben �thelyezt�k.',

        action:
            'Vissza az �ttekint�shez',
    },
} as const

