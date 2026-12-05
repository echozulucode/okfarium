@validation
Feature: Verify capture scope
  As a bundle maintainer
  I want a review to identify what content it actually checked
  So that skipped material does not look like a passing review

  Scenario: Report an incomplete local capture without a conformance verdict
    Given a Markdown page cannot be included in a selected bundle capture
    When the maintainer validates the bundle
    Then the review identifies the omitted material
    And the review does not present the partial capture as a complete pass

  Scenario: Validate an explicitly selected bundle without an index
    Given an explicitly selected bundle has eligible pages but no index
    When the maintainer validates the bundle
    Then the review identifies the default rules it used
    And the review does not claim that the bundle declared a version

  Scenario: Do not claim filesystem completeness from submitted content
    Given the maintainer supplies only a saved set of pages
    When the maintainer validates that snapshot
    Then the review states capture completeness was not assessed
