"""Tests for the text and hash that capabilities are embedded from. Run: python -m unittest"""
import unittest

from capability_text import content_hash, embedding_text

FULL = {
    "id": "acme/review-bot",
    "name": "Review Bot",
    "capabilityType": "mcp_server",
    "description": "Reviews pull requests.",
    "keywords": ["review", "pull requests"],
    "supportedUseCases": [
        {"title": "Review a PR", "description": "Comments on a diff."},
        {"title": "Summarise changes"},
    ],
    "x-classification": {"category": "software_engineering", "subcategories": ["code_review", "testing"]},
    "dependencies": [{"id": "acme/git-tool"}, {"id": "other/missing"}],
}


class EmbeddingTextTest(unittest.TestCase):
    def test_all_fields_in_fixed_order(self):
        self.assertEqual(
            embedding_text(FULL, {"acme/git-tool": "Git Tool"}),
            "Name: Review Bot\n"
            "Type: mcp server\n"
            "Description: Reviews pull requests.\n"
            "Keywords: review, pull requests\n"
            "Use cases: Review a PR — Comments on a diff.; Summarise changes\n"
            "Category: software engineering / code review, testing\n"
            "Depends on: Git Tool, other/missing",
        )

    def test_empty_and_missing_fields_are_left_out(self):
        manifest = {"name": "Only Name", "description": "  ", "keywords": [], "supportedUseCases": None}
        self.assertEqual(embedding_text(manifest), "Name: Only Name")

    def test_dependency_falls_back_to_id_when_not_catalogued(self):
        text = embedding_text({"name": "X", "dependencies": [{"id": "other/missing"}]})
        self.assertEqual(text, "Name: X\nDepends on: other/missing")

    def test_category_without_subcategories(self):
        text = embedding_text({"name": "X", "x-classification": {"category": "data_analytics"}})
        self.assertEqual(text, "Name: X\nCategory: data analytics")

    def test_unexpected_shapes_are_ignored(self):
        manifest = {"name": "X", "keywords": "not-a-list", "supportedUseCases": ["text"], "x-classification": "odd"}
        self.assertEqual(embedding_text(manifest), "Name: X")


class ContentHashTest(unittest.TestCase):
    def test_same_input_gives_same_hash(self):
        self.assertEqual(content_hash("model-a", "text"), content_hash("model-a", "text"))

    def test_changes_with_text_or_model(self):
        base = content_hash("model-a", "text")
        self.assertNotEqual(base, content_hash("model-a", "text!"))
        self.assertNotEqual(base, content_hash("model-b", "text"))


if __name__ == "__main__":
    unittest.main()
