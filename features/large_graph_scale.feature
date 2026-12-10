Feature: Explore very large knowledge bundles
  Overview fidelity may change with zoom, but the indexed graph remains exact.

  @OKF-G4-01 @desktop
  Scenario: The large bundle opens to a complete overview
    Given the large dense reference bundle is indexed
    When I open Full Graph
    Then I can see the category overview and the complete bundle counts
    And I can distinguish the geometry drawn from the total relationships
    And no link is reported missing merely because it is aggregated

  @OKF-G4-02
  Scenario: Search finds a concept that is not being drawn
    Given the large graph is zoomed out
    And a concept has no label visible in the overview
    When I search for that concept and select it
    Then the graph centers on the exact concept
    And I can inspect its original incoming and outgoing link evidence

  @OKF-G4-03
  Scenario: A late viewport response does not undo navigation
    Given a request for detail in the first area is still running
    When I move to the second area and its detail arrives first
    And the first area's response arrives late
    Then the second area remains displayed and selected

  @OKF-G4-04
  Scenario: A failed rebuild preserves the last complete generation
    Given I am viewing a graph from the last completed index generation
    When a refresh fails before publishing its new generation
    Then the previous graph and its evidence remain available
    And the app identifies the graph as stale
    And the saved bundle registration remains unchanged

  @OKF-G4-05 @planned
  Scenario: Oversized capture reports the unmet limit
    Given an input exceeds the supported capture budget
    When the bundle is indexed
    Then I see the exceeded limit and why indexing did not complete
    And I do not see a partial graph represented as complete

  @OKF-G4-06 @desktop
  Scenario: A selected line can cross a tile with both endpoints off-screen
    Given a relationship crosses two adjacent visible tiles
    And neither endpoint is visible
    When I pan across their seam
    Then both fragments represent one exact relationship
    And the line does not disappear merely because its endpoints are off-screen

  @OKF-G4-07 @desktop
  Scenario: A late search reply cannot restore the old graph view
    Given a search request is waiting against the current graph
    When a graph refresh publishes a new generation and I run a new search
    And the prior search reply arrives late
    Then the new search results remain displayed

  @OKF-G4-08 @desktop
  Scenario: Full Graph stays a graph and groups are optional
    Given a large indexed bundle contains several folder groups and no concept-to-concept links
    When I open Full Graph
    Then I see the graph canvas and not the cards
    When I choose Group map and open a group
    Then I see that group's concepts without implied dependencies
    When I open a concept and return from the Reader
    Then I am still in the same group
    And Back to full graph restores the canvas

  @OKF-G4-09 @desktop
  Scenario: Concept search works beyond the open group and loaded pages
    Given I am browsing the group map
    When I search for a concept outside the currently displayed group
    Then I can jump to its group and open its article

  @OKF-G4-10 @desktop
  Scenario: Zoom reveals concepts in the same circular cluster
    Given a large live graph with folder groups
    When I hover a circle on the overview
    Then I see its full group name and concept count
    When I focus that circle and the camera settles
    Then concepts become available inside the same circle
    And I can select a concept directly on the canvas
    When I fit the graph again
    Then the circle returns to its original overview position
