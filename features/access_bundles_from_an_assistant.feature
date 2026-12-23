@mcp
Feature: Access bundles from an assistant
  As a MCP client operator
  I want to let an assistant consult explicitly selected local bundles
  So that the assistant can use local knowledge without an account

  Scenario: Discover configured bundles
    Given the operator explicitly configures multiple local bundles
    When the client asks which bundles are available
    Then each selected bundle has a distinct session identity
    And absolute host paths are not returned

  Scenario: Search within the selected bundle
    Given several configured bundles contain Cold Start
    When the client searches a chosen bundle
    Then all matches come from the chosen bundle

  Scenario: Read the exact captured page
    Given the client has a page location from search
    When the client requests the page
    Then the result contains the original content from that snapshot

  Scenario: Page through validation findings
    Given a selected bundle has more findings than requested in a page
    When the client requests the next portion of findings
    Then the portion continues without repeating earlier findings
    And the findings refer to the same snapshot

  Scenario: Retrieve the graph promised by a tool result
    Given a client has a graph reference from the current session
    When the client retrieves the reference
    Then the graph identifies the same snapshot as the tool result

  Scenario: Handle an unavailable graph reference
    Given a graph reference is no longer retained by the server
    When the client retrieves the reference
    Then the client is told the graph is unavailable

  Scenario: Reject an invalid tool request without losing the session
    Given a client is connected to a local bundle session
    When the client sends an invalid tool request
    Then the client receives a tool error
    And the session remains usable

  Scenario: Reuse knowledge across active sessions
    Given several assistant sessions select the same local bundle
    When those sessions request knowledge from that bundle together
    Then their answers use the same complete snapshot
    And opening additional sessions does not repeat the initial indexing work

  Scenario: Keep published knowledge available through a failed refresh
    Given a local bundle has a readable snapshot
    When refreshing the bundle is interrupted
    Then the client can still read the previous snapshot
    And the unfinished snapshot is not offered as current

  Scenario: Connect before reading source content
    Given a local bundle has not been indexed
    When the assistant connects and discovers the bundle
    Then the connection and discovery succeed
    And discovery does not build the bundle index

  @OKF-I014
  Scenario: List bundles without reading them when the index is off
    Given the operator turned the shared index off
    When the assistant asks which bundles are available
    Then the bundles are listed without reading their pages

  @OKF-I019
  Scenario: Share a newly saved folder by default
    Given an assistant uses saved mode
    When I add a new folder in Desktop
    Then its switch is on in Settings under Assistant access
    And no sharing controls appear in the bundle list
    And the assistant can read the new bundle without reconnecting
    And an explicitly restricted client still sees only its configured folders

  @OKF-I019
  Scenario: Opt into the Desktop library
    Given the operator selects saved mode and more than eight bundles are shared
    When an assistant reads each page of the library
    Then it sees every shared folder with a stable ID and no host path
    And a missing or refused folder has its own reason

  @OKF-I019
  Scenario: Honor a sharing change in an open connection
    Given the assistant has read a bundle and obtained a graph link
    When Desktop forgets the bundle or turns off its switch in Assistant access
    Then the next read and the earlier graph link are refused
    And a newly shared folder can be read without restarting
    And reordering the list never redirects an ID to another folder

  @OKF-I019
  Scenario: Fail closed when settings are unavailable
    When the saved list is empty or damaged
    Then the server starts and explains its status without changing settings
    And explicit folder configurations remain independent

  Scenario: Inspect immediate relationships without requesting an entire graph
    Given the client has identified Line Check
    When the client requests relationships around Line Check
    Then the client can distinguish incoming and outgoing links
    And the result identifies the supporting source passages
