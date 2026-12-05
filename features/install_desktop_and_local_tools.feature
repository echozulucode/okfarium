@package
Feature: Install OKFarium Desktop and local tools
  A recipient can install Desktop and use its companion CLI and local MCP
  without first cloning the source or installing a development toolchain.

  Scenario: Install the Windows package without a prior WebView2 installation
    Given a supported Windows x64 workstation without WebView2
    When the user runs the local installer with networking disabled
    Then the user can start OKFarium from Start
    And the installed CLI can validate a fictional bundle
    And an assistant can launch the installed CLI as a local MCP server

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
