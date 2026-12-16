"""What a resume parser gets out of a PDF: page count and the text layer, as JSON.

Usage: python check_pdf.py <file.pdf>  ->  {"pages": ["text of page 1", ...]}
"""
import json
import sys

from pypdf import PdfReader

print(json.dumps({"pages": [p.extract_text() or "" for p in PdfReader(sys.argv[1]).pages]}))
