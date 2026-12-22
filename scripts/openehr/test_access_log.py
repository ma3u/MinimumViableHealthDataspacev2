# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for access_log.py's events and verdicts (no network, no Neo4j)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import access_log  # noqa: E402

UID = "cd73ea0b-ae2f-4a05-baa5-33f373191049::ehrbase.alpha-klinik.local::2"
COMPOSITION = {"ehrId": "e1", "subject": "patient-2000", "uid": UID, "templateId": "MVHD Lab Report"}


def audit(code: str, at: str, committer: dict) -> dict:
    return {
        "system_id": "ehrbase.alpha-klinik.local",
        "time_committed": {"value": at},
        "change_type": {"defining_code": {"code_string": code}},
        "committer": committer,
    }


USER = {
    "external_ref": {"id": {"value": "40be2ae8-52ca-4078-8704-45ecbbce6bef"}},
    "name": "EHRbase Internal ehrbase-user",
    "identifiers": [{"id": "ehrbase-user"}],
}
HISTORY = {
    "items": [
        {"version_id": {"value": UID.replace("::2", "::1")}, "audits": [audit("249", "2026-12-22T13:33:41Z", USER)]},
        {
            "version_id": {"value": UID},
            "audits": [audit("251", "2026-12-22T14:00:00Z", USER), audit("666", "2026-12-22T15:00:00Z", USER)],
        },
    ]
}


class Events(unittest.TestCase):
    def test_one_commit_per_version_with_its_change_type_and_time(self):
        events = access_log.commit_events(COMPOSITION, HISTORY)
        self.assertEqual([e["changeType"] for e in events], ["249", "251"])
        self.assertEqual(events[1]["occurred"], "2026-12-22T14:00:00Z")
        self.assertEqual(events[1]["documentId"], f"{access_log.VERSION_SYSTEM}|{UID}")
        self.assertEqual(events[0]["actorId"], "ehrbase-user")
        self.assertEqual({e["patientId"] for e in events}, {"patient-2000"})

    def test_the_committer_falls_back_to_the_party_ref_and_then_the_name(self):
        self.assertEqual(access_log.committer_of({"committer": {"external_ref": USER["external_ref"]}}), "40be2ae8-52ca-4078-8704-45ecbbce6bef")
        self.assertEqual(access_log.committer_of({"committer": {"name": "Dr. Who"}}), "Dr. Who")
        self.assertEqual(access_log.committer_of({}), "unknown")

    def test_a_read_names_the_hub_as_reader_and_the_cdr_as_source(self):
        event = access_log.read_event(COMPOSITION, "2026-12-22T16:00:00.000Z")
        self.assertEqual(
            (event["event"], event["actorId"], event["actorRole"], event["sourceSystem"]),
            ("cdr-read", access_log.READER, "SYSTEM", "ehrbase.alpha-klinik.local"),
        )

    def test_counts_per_person(self):
        events = access_log.commit_events(COMPOSITION, HISTORY) + [access_log.read_event(COMPOSITION, "x")]
        self.assertEqual(access_log.per_person(events), {"patient-2000": {"cdr-commit": 2, "cdr-read": 1}})


class FailClosed(unittest.TestCase):
    def test_a_read_that_cannot_be_recorded_raises_before_the_read(self):
        def refuse(proxy, event):
            raise access_log.roundtrip.StepError("/audit/record: HTTP 503")

        log: list = []
        original = access_log.post
        access_log.post = refuse
        try:
            with self.assertRaises(access_log.roundtrip.StepError):
                access_log.recorder("http://proxy", log)(COMPOSITION)
        finally:
            access_log.post = original
        self.assertEqual(log, [])


GOOD = {
    "versionsInCdr": 9,
    "commitsAppended": 9,
    "secondCopyAppended": 0,
    "compositionsRead": 9,
    "readsAppended": 9,
    "chainVerified": True,
    "chainCheck": 'audit chain "record": intact, 18 record(s)',
    "probes": 40,
    "leaks": [],
}


def failing(**changes) -> list[str]:
    return [v["check"] for v in access_log.verdicts({**GOOD, **changes}) if not v["passed"]]


class Verdicts(unittest.TestCase):
    def test_a_complete_log_passes(self):
        self.assertEqual(failing(), [])

    def test_a_copy_that_appends_twice_fails(self):
        self.assertEqual(failing(secondCopyAppended=9), ["Copying again appends nothing"])

    def test_a_read_off_the_chain_fails(self):
        self.assertEqual(failing(readsAppended=8), ["Every read of path 1 is on the chain as a cdr-read"])

    def test_a_leak_fails_and_so_does_a_probe_that_searched_nothing(self):
        self.assertEqual(failing(leaks=["Maria"]), ["No name or clinical value is on the chain"])
        self.assertEqual(failing(probes=0), ["No name or clinical value is on the chain"])


if __name__ == "__main__":
    unittest.main()
