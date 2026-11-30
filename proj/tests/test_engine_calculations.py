import unittest
from io import BytesIO

from pypdf import PdfReader

import engine


class AnalysisCalculationTests(unittest.TestCase):
    def build_analysis_seven(self, overrides=None):
        standards = [
            {"standard": f"Test standard {number}", "requirement": f"Test clause {number}"}
            for number in range(1, 7)
        ]
        standards.append({
            "standard": "AS 4100",
            "requirement": "Coupling plate and bolt bearing check",
        })
        data = {
            "atm": "2000",
            "materials": [{
                "material": "Test steel",
                "fu": "400",
                "fy": "300",
                "young": "200",
                "nu": "0.3",
                "rho": "7850",
            }],
            "cp_n": "4",
            "cp_bolt": "M12",
            "cp_grade": "8.8",
            "cp_t": "10",
            "cp_d": "13",
            "cp_ae": "30",
            "standards": standards,
        }
        data.update(overrides or {})

        pdf, _, _ = engine.build(
            data=data,
            selected=["index", "a1", "a2", "a3", "a4", "a5", "a6", "a7"],
        )
        return "\n".join(
            page.extract_text() or ""
            for page in PdfReader(BytesIO(pdf)).pages
        )

    def test_analysis_seven_uses_material_list_and_metric_bolt_size(self):
        text = self.build_analysis_seven({})

        self.assertIn("Diameter of the bolt = df = 12 mm", text)
        self.assertIn("Vb = 153,600 N = 153.6 kN", text)
        self.assertIn("Vb = 120,000 N = 120.0 kN", text)
        self.assertIn("108.0 kN", text)
        self.assertIn("Vb* = 7.4 kN", text)

    def test_analysis_seven_does_not_pass_without_edge_distance(self):
        text = self.build_analysis_seven({"cp_ae": ""})

        self.assertIn("[ Edge distance (ae) ]", text)
        self.assertIn("[ Bearing check verdict ]", text)
        self.assertNotIn("satisfies the bearing requirements", text)

    def test_analysis_six_weld_check_placeholder_and_calculation(self):
        standards = [{"standard": "ADR 62/02", "requirement": "14.4 Safety chain"}]
        pdf, _, _ = engine.build(data={"standards": standards})
        text = "\n".join(
            page.extract_text() or ""
            for page in PdfReader(BytesIO(pdf)).pages
        )
        self.assertIn("Include weld check? [ Include weld check? ]", text)

        data = {
            "atm": "2000",
            "fy": "300",
            "sc_weld": "Yes",
            "sc_t": "10",
            "sc_d": "13",
            "sc_n": "2",
            "sc_leg": "6",
            "sc_wlen": "100",
            "sc_fuw": "410",
            "standards": standards,
        }
        pdf, _, _ = engine.build(data=data)
        text = "\n".join(
            page.extract_text() or ""
            for page in PdfReader(BytesIO(pdf)).pages
        )
        normalized_text = " ".join(text.split())
        self.assertIn("Total load capacity of the welded joint", normalized_text)
        self.assertIn("welding joint is passing", normalized_text)


class ApplicantAddressTests(unittest.TestCase):
    def test_certificate_combines_applicant_name_and_multiline_address(self):
        pdf, _, _ = engine.build(
            data={
                "applicant": "Example Applicant Ltd",
                "applicant_address": "Unit 2\n14 Example Road",
            },
            selected=["cert"],
        )
        text = "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(pdf)).pages)

        certificate_line = next(
            line for line in text.splitlines()
            if "Name and address of Applicant:" in line
        )
        self.assertIn("Example Applicant Ltd Unit 2 14 Example Road", certificate_line)


if __name__ == "__main__":
    unittest.main()
