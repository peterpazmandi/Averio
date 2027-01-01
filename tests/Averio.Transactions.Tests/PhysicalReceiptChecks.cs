using System.Net;
using System.Text.Json;
using Averio.Application.Receipts;
using Averio.Infrastructure.Receipts;
using Microsoft.Extensions.Options;

internal static class PhysicalReceiptChecks
{
    private static void Require(bool ok, string detail)
    {
        if (!ok) throw new InvalidOperationException(detail);
    }

    private static void Verify(string text, int[] charges, int[] discounts, int multipliers, string total)
    {
        var draft = ReceiptDraftValidation.Validate(PhysicalReceipt.Parse(text)!);
        var items = draft.Lines.Where(l => l.Kind is "Item" or "Deposit").ToArray();
        Require(items.Select(l => l.Amount).SequenceEqual(charges.Select(n => n + ".00")), "ordered charges");
        Require(draft.Lines.Where(l => l.Kind == "Discount").Select(l => l.Amount)
            .SequenceEqual(discounts.Select(n => n + ".00")), "ordered discounts");
        Require(items.Count(l => l.Quantity != null && l.UnitPrice != null) == multipliers, "quantity count");
        Require(draft.Total == total && draft.Date == "2026-01-01" && draft.Warnings.SequenceEqual(["review_required"]),
            "reconciled transcript: " + string.Join(",", draft.Warnings));
    }

    public static async Task RunAsync()
    {
        Verify(Long, [310,390,143,184,130,622,459,689,400,349,303,205,599,1259,899,4570,188,68,387,
            1998,781,3192,700,2214,3116,600,1558,499,3198,1599,1599,1599,699,299,699,978,279,399,578,
            399,4550,185,139,298,209,215,98,235,199,899,1319,999,445,1299,2799,2799,2799,1999,399,450,
            595,4770,399,750], [-200,-400,-800,-200,-400,-200,-600,-540,-1200,-600,-400,-750,-400,-200,-600,-380],
            27, "60115.00");
        Verify(Folded, [519,519,1038,369,8997,1436,2787,6998,3499,2889,1258,638,153,749,150,2716,1838,360,2200],
            [-460,-540,-2100,-120,-540], 10, "35353.00");
        Verify(Coupon, [399,50,929], [-100,-123], 3, "1155.00");
        var large = PhysicalReceipt.Parse(Long)!;
        Require(large.Lines[0].Description.StartsWith("VÖRÖSHAGYMA")
            && large.Lines[25].Kind == "Deposit" && large.Lines[60].Quantity == "5.000"
            && large.Lines[61].Quantity == "1.562" && PhysicalReceipt.Parse(Coupon)!.Lines[2].Kind == "Deposit", "pairing and deposits");
        Require(PhysicalReceipt.Parse("NYUGTA\n999") == null, "reject unsupported text");
        var bad = Long.Replace("310 C00", "455 C00");
        Require(ReceiptDraftValidation.Validate(PhysicalReceipt.Parse(bad)!).Lines[0] is { PriceCheck: "quantityMismatch", Amount: "455.00" },
            "keep conflicting printed value for review");

        foreach (var open in new[] { false, true })
        {
            var routing = new ReceiptRouting();
            routing.Extraction.PrimaryProvider = open ? "OpenAI" : "Gemini";
            routing.Gemini.ApiKey = routing.OpenAI.ApiKey = "test";
            var id = Guid.NewGuid();
            var labels = JsonSerializer.Serialize(new { labels = new[] { new { index = 0, name = "Hagyma", categoryId = id, amount = "1" } } });
            using var handler = new Fake(open, Long, labels);
            using var client = new HttpClient(handler);
            var service = new GeminiReceiptExtractor(client, Options.Create(routing.Gemini), configuration: Options.Create(routing));
            var enriched = await service.ExtractAsync([1], [new(id, "CatalogueTest")], default);
            Require(handler.Calls == 2 && enriched.Lines[0].SuggestedDescription == "Hagyma"
                && enriched.Lines[0].SuggestedCategoryId == id && enriched.Lines[0].Amount == "310", "isolated enrichment");
            using var verify = new Fake(open, bad, Long);
            using var verificationClient = new HttpClient(verify);
            var reader = new GeminiReceiptExtractor(verificationClient, Options.Create(routing.Gemini), configuration: Options.Create(routing));
            var fixedDraft = await reader.ExtractAsync([1], default);
            Require(verify.Calls == 2 && !fixedDraft.VerificationIncomplete && fixedDraft.Lines[0].Amount == "310", "verified reread");
        }
    }

    private sealed class Fake(bool open, string initial, string second) : HttpMessageHandler
    {
        public int Calls { get; private set; }
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = await request.Content!.ReadAsStringAsync(ct);
            var text = ++Calls == 1 ? initial : second;
            if (Calls == 1) Require(!body.Contains("CatalogueTest") && body.Contains(open ? "original" : "MEDIA_RESOLUTION_ULTRA_HIGH"),
                "original resolution without categories");
            else if (second.StartsWith('{')) Require(body.Contains("CatalogueTest") && !body.Contains("image/jpeg"), "no image during enrichment");
            var json = open ? JsonSerializer.Serialize(new { status = "completed", output = new[] {
                new { type = "message", role = "assistant", content = new[] { new { type = "output_text", text } } } } })
                : JsonSerializer.Serialize(new { candidates = new[] { new { finishReason = "STOP", content = new { parts = new[] { new { text } } } } } });
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json) };
        }
    }

    // Only the sales sections. Synthetic dates, EANs and tender sentinel.
    private const string Long = """
        TESCO
        NYUGTA
        1,470 Kg * 211,00 Ft /Kg
        VÖRÖSHAGYMA LEDIG 310 C00
        0,782 Kg * 499,00 Ft /Kg
        SÁRGARÉPA LEDIG 390 C00
        0,152 Kg * 939,00 Ft /Kg
        PAPRIKA LEDIG 143 C00
        0,142 Kg * 1 299,00 Ft /Kg
        FOKHÁGYM FE LÉ 184 C00
        0,326 Kg * 399,00 Ft /Kg
        LILAHAGYMA LED 130 C00
        0,482 Kg * 1 290,00 Ft /Kg
        PETR.GYÖK. LEDIG 622 C00
        1,180 Kg * 389,00 Ft /Kg
        ÉDESB. LEDIG 459 C00
        TS.EK.LEVESZÖLD 1 KG 689 C00
        1,402 Kg * 285,00 Ft /Kg
        SÁRGA BURGONYA LEDIG 400 C00
        KARALÁBÉ DB 349 C00
        0,608 Kg * 499,00 Ft /Kg
        ZELLER LEDIG 303 C00
        0,588 Kg * 349,00 Ft /Kg
        CÉKLA LEDIG 205 C00
        TS BÉBI RÉPA 300 G 599 C00
        KAP.TOLT.PAP650/400G 1 259 C00
        VECSÉSI VIT.SAL.300G 899 C00
        2,788 Kg * 1 639,00 Ft /Kg
        14.CSÍRKEMELL FILÉ 4 570 A00
        0,210 Kg * 895,00 Ft /Kg
        10.FRISS CS.ALSÓCOMB 188 A00
        0,062 Kg * 1 090,00 Ft /Kg
        5.CSÍRKE LÁB 68 A00
        0,432 Kg * 895,00 Ft /Kg
        11.CSÍRKE FELSÓCOMB 387 A00
        2,000 db * 999,00 Ft /db
        TS d.sertés.30% 500g 1 998 A00
        TS CSÍRKE FCOMB 750G 781 A00
        8,000 db * 399,00 Ft /db
        SOPRONI 0.5L DOB.SÖR 3 192 C00
        14,000 db * 50,00 Ft /db
        ALU visszav. díj 700 E00
        6,000 db * 369,00 Ft /db
        STEFFL SÖR 0.5L DOB. 2 214 C00
        4,000 db * 779,00 Ft /db
        COCA-COLA 1,75L 3 116 C00
        12,000 db * 50,00 Ft /db
        PET visszav. díj 600 E00
        2,000 db * 779,00 Ft /db
        FANTA NAR.1.75 L VV 1 558 C00
        MARK.SARK.GY.L.2 LVV 499 C00
        2,000 db * 1 599,00 Ft /db
        PÖLÖSKEI XXLALMA1,5L 3 198 C00
        PÖLÖSKEI INDIAN1,5L 1 599 C00
        PÖLÖSKEI MÁLNA1,5L 1 599 C00
        PÖLÖSKEI XXL SZÁMÓCA 1 599 C00
        SIÓ BARACK20% 1L 699 C00
        KUBU PÜR 100G ŐSZIB 299 C00
        SIÓ.TAL.ŐSZIB.NAR.1L 699 C00
        3,000 db * 326,00 Ft /db
        TS KRISTÁLYCUKOR1KG 978 C00
        KORONÁS PORCUKOR 0.5 279 C00
        NAGYI SÜT.LISZT 1KG 399 C00
        2,000 db * 289,00 Ft /db
        NAGYI FINOMLISZT 1KG 578 C00
        NT. EXTRA FINOMLISZT 399 C00
        VÉNUSZ NF ÉTOLAJ 5L 4 550 C00
        LUC. FEKETEB. ÖR.20G 185 C00
        HR PETREZSELYEM 5g 139 C00
        2,000 db * 149,00 Ft /db
        LUC,ÖRÖLT KÖMÉNY 20g 298 C00
        LUCUL.EGÉSZ BABÉR.5g 209 C00
        LUCUL SÜLTCSIR,FÜSZ. 215 C00
        H.R.MAJORANNA 6GR 98 C00
        HR TÁRKONY 5G 235 C00
        LUC. FASÍRT KEV. 34G 199 C00
        UNIVER KET.470G/520G 899 C00
        UNIVER MUSTÁR 700 g 1 319 C00
        KOCH'S O.MAJ.KR.450g 999 C00
        GH. Gar. v. m. 750 g 445 C00
        SZÍNES HABKARIKA150G 1 299 B00
        TIBI SZAL.MOGYO.280g 2 799 C00
        TIBI SZA.KÓKUSZ.280g 2 799 C00
        TIBI SZAL.MO.KA.280g 2 799 C00
        BON.SZAL.CI.NAR.280g 1 999 C00
        MAGY.TEJFÖL 20% 330G 399 B00
        TS TEJFÖL 20% 450G 450 B00
        5,000 db * 119,00 Ft /db
        TS KEFÍR 175G 595 B00
        1,562 Kg * 3 054,00 Ft /Kg
        TS TRAPPISTA SAJTTOM 4 770 B00
        SZOLGÁLTATÁSI DÍJ 399 C00
        MINIMUM KOSAR DÍJ 750 C00
        RÉSZÖSSZEG: 67 985 Ft
        CC Fanta nar.1.75 l -200 eC00
        CC Tibi szal.mogyo.2 -400 eC00
        CC Soproni 0.5l dob. -800 eC00
        CC Sió barack20% 1l -200 eC00
        CC Tibi szal.mo.ka.2 -400 eC00
        CC Sió.tal.őszib.nar -200 eC00
        CC Pölöskei xxl szam -600 eC00
        CC Steffl sor 0.5l d -540 eC00
        CC Pöloskei xxlalmal -1 200 eC00
        CC Pölöskei indian1, -600 eC00
        CC Tibi sza.kókusz.2 -400 eC00
        Min basket charge pr -750 eC00
        CC Coca-cola 1,75l -400 eC00
        CC Bon.szal.cl.nar.2 -200 eC00
        CC Pölöskei málna1, -600 eC00
        3408_UDITOITAL TEA G -380 eC00
        ÖSSZESEN: 60 115 Ft
        BANKKARTYA 99999 Ft
        2026.01.01. 10:00
        """;

    private const string Folded = """
        TESCO
        NYUGTA
        TS KÓKUSZ.PÁRNA200G 519 B00
        TS CSOKI.PÁRNA200G 519 B00
        2,000 DB * 519,00 Ft /DB
        TS CHIPS SÓS 150 g 1 038 C00
        TS TOAST KENYÉR 500g 369 B00
        3,000 DB * 2 999,00 Ft /DB
        PREMIUM BACON 2X200G 8 997 C00
        4,000 DB * 359,00 Ft /DB
        GAGA BABY WIPES 72DB 1 436 C00
        3,000 DB * 929,00 Ft /DB
        LARA HY.TÖR.MIN.50DB 2 787 C00
        2,000 DB * 3 499,00 Ft /DB
        VARTA LONGLIFE AAA12 6 998 C00
        VARTA LONGLIFE AA 12 3 499 C00
        OS BEARGL.TUSFÜR. 1L 2 889 C00
        2,000 DB * 629,00 Ft /DB
        MG FÜSTLI GREEK 140g 1 258 C00
        PICK HARM.PÁR. 400G 638 C00
        NÁD MÁJ SNID 110G 153 C00
        P.BORJÚ MÁJAS 150G 749 C00
        2,000 DB * 75,00 Ft /DB
        EFFECT ÉLESZTŐ 42G 150 C00
        4,000 DB * 679,00 Ft /DB
        MAGGI TÉSZTSONKA140g 2 716 C00
        2,000 DB * 919,00 Ft /DB
        PIR.BOD.SZÓ700MLVV 1 838 C00
        2,000 DB * 180,00 Ft /DB
        PIROSKA SZÖRÖ, 7L180 360 C00
        OLVASÓKÖNYV BENEDEK 2 200 A00
        RÉSZÖSSZEG: 39 113 Ft
        CC MG FÜSTLI GREEK 1 -460 eC00
        CC PIR.BOD.SZÓ700MLV -540 eC00
        CC PREMIUM BACON 2X2 -2 100 eC00
        CC TS CHIPS SÓS 150 -120 eC00
        CC LARA HY.TÖR.MIN.5 -540 eC00
        ÖSSZESEN: 35 353 Ft
        BANKKARTYA 99999 Ft
        2026.01.01. 10:00
        """;

    private const string Coupon = """
        ROSSMANN
        NYUGTA
        EAN: 0000000000000 1 DB X 399 Ft
        * APENTA FIT 399 C00
        ENGEDMÉNY -100e C00
        [AKCIÓ ]
        EAN: 0000000000000 1 DB X 50 Ft
        BETDÍJ ÁR 1DB 50 D00
        EAN: 0000000000000 1 DB X 929 Ft
        MECSEK TEJSZAPORITO 929 C00
        RÉSZ-ÖSSZESEN: 1 278
        -10% ROSSMANN KUPON -123e C00
        ÖSSZESEN: 1 155 Ft
        BANKKARTYA 99999 Ft
        2026.01.01. 10:00
        """;
}
