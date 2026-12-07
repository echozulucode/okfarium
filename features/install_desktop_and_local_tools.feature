@package
Feature: Install OKFarium Desktop and local tools
  A recipient can install Desktop and use its companion CLI and local MCP
  without first cloning the source or installing a development toolchain.

  @manual @release @OKF-REL-WIN-01
  Scenario: Install using the offline Windows setup without WebView2
    Given a supported Windows x64 workstation without WebView2
    When the user runs the offline Windows setup with networking disabled
    Then the user can start OKFarium from Start
    And the installed CLI can validate a fictional bundle
    And an assistant can launch the installed CLI as a local MCP server

  @manual @release @OKF-REL-WIN-02
  Scenario: Install using the small Windows setup when WebView2 is present
    Given a supported Windows x64 workstation already has WebView2
    When the user runs the small Windows setup with networking disabled
    Then setup completes without installing another copy of WebView2
    And the user can start OKFarium from Start

  @manual @release @OKF-REL-WIN-03
  Scenario: Install using the small Windows setup when WebView2 is missing
    Given a supported Windows x64 workstation does not have WebView2
    And the workstation can reach the Microsoft runtime download
    When the user runs the small Windows setup
    Then setup installs WebView2 before the user opens OKFarium
    And the user can open a local bundle after networking is disabled

  @manual @release @OKF-REL-WIN-04
  Scenario: Preserve a saved Windows bundle through an in-place upgrade and uninstall
    Given a standard Windows test user saved a fictional bundle using the native folder picker
    When the user upgrades the installed app without removing app data
    Then the new version opens the same saved bundle without adding it again
    And the saved entry and original bundle files are unchanged
    When the user uninstalls the new version without deleting app data
    Then the installed programs are removed and the original bundle files are unchanged

  Scenario: Install the Ubuntu desktop package
    Given a supported Ubuntu x64 workstation with the required system libraries available
    When the user installs the Debian package
    Then the user can start OKFarium from their application menu
    And the installed CLI can validate a fictional bundle
    And an assistant can launch the installed CLI as a local MCP server

  Scenario: Read a graph from the installed local MCP server
    Given the installed local MCP server is configured with a fictional bundle
    When an assistant requests a JSON graph and reads its resource in that connection
    Then the resource body contains the fictional bundle relationships

  Scenario: Uninstall without changing external bundles
    Given OKFarium is installed and a bundle is stored outside its installation directory
    When the user uninstalls OKFarium using the platform package manager
    Then the package-managed applications are removed
    And the external bundle is unchanged

  Scenario: Find versions and offline setup help in an installed app
    Given OKFarium Desktop and its local tools were installed
    When the user opens About and Setup
    Then Desktop and CLI MCP build versions are shown separately
    And the current index configuration is shown without modifying it
    And the user can open the bundled getting started PDF and MCP examples

  Scenario: Keep desktop layout preferences on this device
    Given the user has adjusted the card size and hidden the Bundles panel
    When the user reopens Desktop
    Then their workspace layout is restored
    When they reset the layout in About and Setup
    Then the default card size and Bundles panel visibility are restored
