"""Static, hand-written project knowledge for Bang Jo's ``scope=meta`` answers.

This is deliberately NOT queried from the live DB: it is stable product
documentation, versioned in source, so the assistant can describe the project
itself without inventing figures it cannot retrieve. Keep every slice short and
factual; numbers that change belong in a context builder, not here.
"""

import re

PROJECT_KNOWLEDGE: dict[str, str] = {
    "tentang": (
        "EcoTraffic-GIS adalah dasbor WebGIS pemantauan emisi lalu lintas untuk satu kamera "
        "CCTV di Simpang Balaikota, Jalan Kenari, Yogyakarta. Dasbor menampilkan arus kendaraan, "
        "VKT, dan emisi delapan polutan dari kamera tersebut."
    ),
    "live_histori": (
        "Data live adalah pembacaan terbaru dari pelacakan kendaraan pada frame CCTV terkini. "
        "Data historis adalah fakta tersimpan dari pemrosesan sebelumnya, dipakai untuk tabel "
        "riwayat, tren, dan ekspor. Nilai historis yang ditandai interpolasi atau perkiraan "
        "bukan pengamatan langsung; data live adalah hasil pengamatan pada jendela observasi."
    ),
    "emisi": (
        "Emisi dihitung dari jumlah kendaraan yang dilacak kamera (mobil, motor, bus, truk) "
        "dikalikan faktor emisi tiap polutan, lalu dinyatakan sebagai laju kg per jam. Delapan "
        "polutan fisik yang tersedia: CO2, CO, NOx, SO2, HC, CH4, N2O, dan TSP (partikulat). "
        "Selain itu tersedia CO2eq (karbon dioksida ekuivalen) sebagai metrik turunan gas rumah "
        "kaca menggunakan IPCC AR6 GWP100: CO2eq = CO2 + 27 × CH4 + 273 × N2O. CO2eq tidak "
        "dijumlahkan ke total massa fisik agar tidak terjadi penghitungan ganda."
    ),
    "kendaraan": (
        "Volume kendaraan dinyatakan sebagai arus kendaraan per jam. VKT (vehicle kilometres "
        "travelled) menggabungkan arus itu dengan panjang segmen Jalan Kenari dan dinyatakan "
        "dalam km per jam. Keduanya dihitung dari lintasan kendaraan yang melewati area pantau kamera."
    ),
    "sumber_data": (
        "Data berasal dari satu kamera CCTV Simpang Balaikota yang diproses dengan YOLO dan "
        "pelacakan ByteTrack. Hasilnya disimpan sebagai fakta segmen ber-versi di PostgreSQL "
        "dan status live terbaru di Redis. Kesegaran data ditandai segar/menua/basi; nilai "
        "perkiraan selalu ditandai sebagai perkiraan, bukan pengukuran."
    ),
    "kemampuan": (
        "Bang Jo bisa menjelaskan kondisi kamera, arus kendaraan, VKT, dan emisi delapan "
        "polutan di Simpang Balaikota/Jalan Kenari - baik data live maupun historis - serta "
        "cara kerja dasbor ini. Bang Jo menjawab dalam Bahasa Indonesia atau Inggris, tidak "
        "bisa menjawab topik di luar transportasi/emisi/dasbor, dan tidak bisa mengubah data."
    ),
}

# Indonesian + English phrasings, since users mix languages. Ordered so the most
# specific intent wins when several overlap.
_META_KEYWORDS: list[tuple[str, str]] = [
    (
        "tentang",
        (
            r"\b(apa itu|apakah itu|apa sih|what is|what's)\b.*\b"
            r"(ecotraffic|eco ?traffic|aplikasi|dasbor|dashboard|proyek|project|webgis|situs|sistem)\b"
        ),
    ),
    ("tentang", r"\beco ?traffic\b"),
    (
        "live_histori",
        (
            r"\b(apa bedanya|bedanya|beda|perbedaan|difference)\b.*\b"
            r"(live|histori|historis|riwayat|replay|real ?time|mode)\b"
        ),
    ),
    ("live_histori", r"\b(mode|data)\s+(live|histori|historis|replay)\b"),
    (
        "emisi",
        (
            r"\b(apa itu|what is|cara hitung|gimana cara|bagaimana cara|dari mana|rumus|how)\b"
            r".*\b(emisi|emission|polutan|pollutant|co2eq|co₂eq|gwp|kg ?/ ?jam|gram per jam)\b"
        ),
    ),
    (
        "kendaraan",
        (
            r"\b(apa itu|what is|cara hitung|gimana cara|bagaimana cara|dari mana|rumus)\b"
            r".*\b(vkt|volume|arus|kendaraan|vehicle|flow)\b"
        ),
    ),
    (
        "sumber_data",
        r"\b(data|datanya)\b.*\b(dari mana|dari|bersumber|sumber|source|asal)\b",
    ),
    ("sumber_data", r"\b(sumber|source)\b.*\b(data)\b"),
    (
        "sumber_data",
        r"\b(data)\b.*\b(fresh|stale|basi|kadaluarsa|terbaru|update|perkiraan)\b",
    ),
    (
        "kemampuan",
        r"\b(kamu|anda|bang ?jo)\b.*\b(bisa apa|bisa apa saja|kemampuan|capabilities|ngapain)\b",
    ),
]

_META_PATTERNS: list[tuple[str, re.Pattern]] = [
    (topic, re.compile(pattern, re.IGNORECASE)) for topic, pattern in _META_KEYWORDS
]

# Fallback slices when the wording is clearly about the project but matches no
# specific keyword: the project identity, its data provenance, and its limits.
_FALLBACK_TOPICS = ("tentang", "sumber_data", "kemampuan")


def is_meta_query(text: str) -> bool:
    """True when the question is about the project itself, not a data lookup."""
    return any(pattern.search(text or "") for _, pattern in _META_PATTERNS)


def build_meta_context(text: str) -> dict:
    """Static project-knowledge slice instead of a SQL query.

    Returns every slice matched by the question; a project-shaped question with
    no specific match gets the default slices. No DB access, no LLM call.
    """
    topics = list(
        dict.fromkeys(
            topic for topic, pattern in _META_PATTERNS if pattern.search(text or "")
        )
    )
    if not topics:
        topics = list(_FALLBACK_TOPICS)
    return {
        "scope": "meta",
        "topik": topics,
        "pengetahuan": {topic: PROJECT_KNOWLEDGE[topic] for topic in topics},
        "catatan": (
            "Ini pengetahuan proyek yang statis. Jawab dari sini walau tidak ada data live, "
            "dan jangan mengarang angka pengukuran."
        ),
    }
