import { styled } from 'styled-components'

const NavbarIcon = styled.button.attrs({ type: 'button' })`
  -webkit-app-region: none;
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  border-radius: 8px;
  height: 30px;
  padding: 0 7px;
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  transition: all 0.2s ease-in-out;
  cursor: pointer;
  .anticon {
    color: var(--color-icon);
    font-size: 16px;
  }
  &:hover {
    background-color: var(--color-background-mute);
    color: var(--color-icon-white);
  }
  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
`

export default NavbarIcon
