@cli
Feature: Index exact relationships in a large local graph
  Exact evidence does not depend on how much geometry the desktop can draw.

  @OKF-G2-01
  Scenario: Index the combined large reference bundle without dropping evidence
    Given the dense reference bundle contains repeated link occurrences and navigation pages
    When I build the local graph index
    Then it reports all indexed concepts and navigation pages
    And repeated source occurrences roll up to one directed edge per kind
    And each occurrence still points to its original source line

  @OKF-G2-02
  Scenario: A refresh does not mix generations in a paged read
    Given I have the next-page cursor and source evidence from the active generation
    When a refresh publishes different relationships and edits that evidence
    Then the previous generation returns its original next page and source line while retained
    And using the old cursor with the new generation gives a cursor mismatch
    And an expired generation is explicitly reported rather than silently replaced

  @OKF-G2-03
  Scenario: Interrupted or oversized capture keeps the last known good graph
    Given a complete graph generation already exists
    When a later capture fails or is interrupted before publication
    Then the last known good generation is still the active one
    And no partial generation is available to read
