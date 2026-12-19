"""Regulatory context for car performance.

Competition power-unit limits are event and document-version specific. Until an
exact FIA event document and its applicability have been checked, return no
event-specific numeric limit. A regulatory maximum is never an observation of
the energy deployment on an individual lap.
"""


# FIA Power Unit Information, page 2, C5.2.10 and C5.12.8.
# Round, race, overtake, qualifying, practice, out-lap MJ, metres, kW/s, document.
LIMITS_2026 = {
    "Australian Grand Prix": (1, 8.0, 8.5, 7.0, 8.5, 8.5, 3518, 50, "decision-document/2026_australian_grand_prix_-_power_unit_information.pdf"),
    "Chinese Grand Prix": (2, 8.5, 9.0, 9.0, 9.0, 9.0, 3125, 100, "decision-document/2026_chinese_grand_prix_-_power_unit_information.pdf"),
    "Japanese Grand Prix": (3, 8.5, 9.0, 8.0, 9.0, 9.0, 3472, 100, "decision-document/2026_japanese_grand_prix_-_power_unit_information.pdf"),
    "Miami Grand Prix": (4, 8.5, 9.0, 8.0, 9.0, 9.0, 3346, 100, "decision-document/2026_miami_grand_prix_-_power_unit_information.pdf"),
    "Canadian Grand Prix": (5, 8.0, 8.5, 6.0, 8.5, 8.5, 2682, 100, "decision-document/2026_canadian_grand_prix_-_power_unit_information.pdf"),
    "Monaco Grand Prix": (6, 8.5, 9.0, 9.0, 9.0, 9.0, 1388, 100, "decision-document/2026_monaco_grand_prix_-_power_unit_information.pdf"),
    "Barcelona Grand Prix": (7, 8.5, 9.0, 7.0, 9.0, 9.0, 2440, 100, "decision-document/2026_barcelona-catalunya_grand_prix_-_power_unit_information_v2.pdf"),
    "Austrian Grand Prix": (8, 8.0, 8.5, 6.0, 8.5, 8.5, 2923, 100, "decision-document/2026_austrian_grand_prix_-_power_unit_information.pdf"),
    "British Grand Prix": (9, 8.0, 8.5, 6.5, 8.5, 8.5, 3833, 50, "decision-document/2026_british_grand_prix_-_power_unit_information.pdf"),
    "Belgian Grand Prix": (10, 8.5, 9.0, 7.0, 9.0, 9.0, 4594, 50, "decision-document/2026_belgian_grand_prix_-_power_unit_information.pdf"),
    "Hungarian Grand Prix": (11, 8.5, 9.0, 9.0, 9.0, 9.0, 1885, 100, "decision-document/2026_hungarian_grand_prix_-_power_unit_information.pdf"),
    "Dutch Grand Prix": (12, 8.5, 9.0, 7.5, 9.0, 9.0, 2411, 100, "documents/doc_3_-_2026_dutch_grand_prix_-_power_unit_information.pdf"),
    "Italian Grand Prix": (13, 7.0, 7.5, 5.0, 7.5, 9.0, 4218, 50, "decision-document/2026_italian_grand_prix_-_power_unit_information.pdf"),
    "Spanish Grand Prix": (14, 8.5, 9.0, 7.5, 9.0, 9.0, 3206, 100, "decision-document/2026_spanish_grand_prix_-_power_unit_information_v2.pdf"),
    "Azerbaijan Grand Prix": (15, 8.5, 9.0, 8.5, 9.0, 9.0, 3796, 50, "decision-document/2026_azerbaijan_grand_prix_-_power_unit_information.pdf"),
    "Bahrain Grand Prix": (16, 8.5, 9.0, 7.5, 9.0, 9.0, 3365, 100, "decision-document/2026_bahrain_grand_prix_in_malaysia_-_power_unit_information.pdf"),
    "Singapore Grand Prix": (17, 8.5, 9.0, 9.0, 9.0, 9.0, 2185, 100, "decision-document/2026_singapore_grand_prix_-_power_unit_information.pdf"),
    "United States Grand Prix": (18, 8.5, 9.0, 8.5, 9.0, 9.0, 2847, 100, "decision-document/2026_united_states_grand_prix_-_power_unit_information.pdf"),
    "Mexico City Grand Prix": (19, 8.5, 9.0, 8.5, 9.0, 9.0, 2101, 100, "decision-document/2026_mexico_city_grand_prix_-_power_unit_information.pdf"),
    "São Paulo Grand Prix": (20, 8.0, 8.5, 6.5, 8.5, 9.0, 2278, 100, "decision-document/2026_sao_paulo_grand_prix_-_power_unit_information_v2.pdf"),
    "Las Vegas Grand Prix": (21, 8.0, 8.5, 6.0, 8.5, 9.0, 4448, 50, "decision-document/2026_las_vegas_grand_prix_-_power_unit_information.pdf"),
    "Qatar Grand Prix": (22, 8.0, 8.5, 6.5, 8.5, 9.0, 3108, 100, "decision-document/2026_qatar_grand_prix_-_power_unit_information_v2.pdf"),
    "Abu Dhabi Grand Prix": (23, 8.5, 9.0, 6.5, 9.0, 9.0, 3065, 100, "decision-document/2026_abu_dhabi_grand_prix_-_power_unit_information_v2.pdf"),
}


def get_fia_energy_envelope(year, event_name, session="Q"):
    if year is None:
        return None
    if year < 2026:
        return {
            "regulation_generation": "2014-2025-hybrid",
            "mgu_h_present": True,
            "is_competition_specific": False,
            "data_status": "generation_only",
        }
    data = {
        "regulation_generation": "2026-active-aero",
        "mgu_h_present": False,
        "mgu_k_power_kw": 350.0 if year == 2026 else None,
        "session_type": session,
        "event": event_name,
        "recharge_limit_mj": None,
        "race_overtake_recharge_mj": None,
        "power_limited_distance_m": None,
        "is_competition_specific": False,
        "data_status": "event_document_not_verified",
        "source_url": "https://www.fia.com/regulation/fia-formula-1-technical-regulations",
    }

    row = LIMITS_2026.get(event_name) if year == 2026 else None
    if not row:
        return data
    number, race, overtake, qualifying, practice, out, distance, rate, document = row
    current = {"Q": qualifying, "Qualifying": qualifying, "R": race, "Race": race}.get(session)
    if current is None:
        return data
    revised = number in (6, 17)
    # B7.2.2–3 permits overtake throughout enabled lap-time sessions.
    # R1–3 list both states. R4 onward specify the practice/Q curve.
    base = "rev1" if revised else "base"
    data.update(qualifying_curve=base + "-overtake",
                qualifying_enabled_assumption=number <= 3,
                race_standard_at_300_kw=electrical_ceiling_kw(300, base+"-standard"),
                race_overtake_at_300_kw=electrical_ceiling_kw(300, base+"-overtake"),
                race_curve="rev1" if revised else "base",
                alternative_curve=("alt2" if number == 17 else "alt1") if number >= 4 and number != 6 else None,
                fuel_input_limit_mj_h=3000, usable_charge_window_mj=4,
                round=number, recharge_limit_mj=current, race_overtake_recharge_mj=overtake,
                race_recharge_mj=race, qualifying_recharge_mj=qualifying,
                practice_recharge_mj=practice, out_lap_recharge_mj=out,
                power_limited_distance_m=distance, power_reduction_kw_s=rate,
                is_competition_specific=True, data_status="published_limits",
                source_url="https://www.fia.com/system/files/"+document+"#page=2")
    return data

def electrical_ceiling_kw(speed, curve):
    """DC propulsion upper envelope from the selected FIA C5.2.8 chart."""
    if curve == 'base-standard':
        kw = min(1800-5*speed, 6900-20*speed)
    elif curve == 'base-overtake':
        kw = 7100-20*speed
    elif curve == 'rev1-standard':
        kw = 3.5*(300-speed)
    elif curve == 'rev1-overtake':
        kw = min(750-2*speed, 15*(310-speed))
    elif curve in ('alt1', 'alt2'):
        return min(250., electrical_ceiling_kw(speed, 'base-standard' if curve == 'alt1' else 'rev1-standard'))
    else:
        raise ValueError('Unknown FIA curve')
    return max(0., min(350., kw))


def fuel_input_kw(rpm):
    """C5.2.3/4 upper bound on chemical input only. Partial load can limit it further."""
    return min(3000., .27*rpm+165)/3.6 if 0 < rpm <= 15000 else None
