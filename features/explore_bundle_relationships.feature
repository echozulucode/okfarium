@graph
Feature: Explore bundle relationships
  As a Desktop reader
  I want to see how the concepts in a bundle fit together
  So that I can explore connections and open their source

  Scenario: Build Full Graph from an open bundle
    Given Bench Notes is open
    When the reader opens Full Graph
    Then the graph shows the concepts from Bench Notes without a separate graph import

  Scenario: Inspect the evidence for a relationship
    Given a relationship links Cold Start to Line Check
    When the reader inspects the relationship
    Then the graph identifies the passage where the relationship appears

  Scenario: Read a concept from its graph node
    Given the graph represents an open local bundle
    When the reader opens a concept from the graph
    Then the corresponding article opens

  Scenario: Review a previously exported graph
    Given the reader has a compatible saved graph
    When the reader imports the graph snapshot
    Then the graph is available without opening the original bundle
    And the import does not grant access to local articles

  Scenario: Distinguish navigation from concept relationships
    Given a bundle contains only navigation pages
    When the reader opens Full Graph
    Then the graph does not present navigation links as concept relationships

  Scenario: Find a concept in a crowded graph
    Given the graph contains several topics
    When the reader searches the graph for Cold Start
    Then the matching concept can be brought into view

  Scenario: Explore different areas of a graph
    Given the reader is viewing Full Graph
    When the reader pans or zooms
    Then the graph remains available at the chosen view

  Scenario: Return to the selected saved graph
    Given the reader opened a saved graph alongside a local bundle
    When the reader returns to Full Graph from the library
    Then the saved graph is still the selected graph
    And it does not offer access to local articles

  Scenario: Hide graph actions that cannot affect a navigation-only bundle
    Given a bundle contains only navigation pages
    When the reader opens Full Graph
    Then the empty view explains why there are no concepts
    And graph zoom and concept search are not offered
